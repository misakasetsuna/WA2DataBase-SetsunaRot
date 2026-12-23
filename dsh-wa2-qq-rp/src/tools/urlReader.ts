import dns from "node:dns/promises";
import net from "node:net";
import type { FallbackLlmClient } from "../llm/agyClient.js";
import type { MessageScope } from "../types.js";

const URL_RE = /https?:\/\/[^\s<>"'`\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]+/gi;
const TRAILING_PUNCT_RE = /[),.;!?，。！？；：、】》」』”’）\]}]+$/u;
const MAX_URLS_PER_TURN = 2;
const TIER1_TIMEOUT_MS = 8_000;
const TIER1_MAX_BYTES = 1_572_864; // 1.5 MB
const TIER1_MIN_TEXT_CHARS = 150;
const TIER2_TIMEOUT_MS = 15_000;
const TIER2_MAX_CHARS = 12_000;
const SUMMARY_MAX_CHARS = 800;

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export const URL_SUMMARY_PROMPT_TEMPLATE = `请结合用户的消息，把下面抓取到的网页内容客观浓缩为不超过 750 字的清晰要点摘要（保留关键标题、数字统计、评分偏好、代表作品/列表亮点等事实信息，纯文本，禁 Markdown 粗体 **）：

【用户消息】
{{userMessage}}

【网页正文】
{{mergedRaw}}`;

export type DnsLookupFn = (
  hostname: string,
) => Promise<Array<{ address: string; family: number }>>;

export interface UrlReadSingleResult {
  url: string;
  ok: boolean;
  tier: "tier1_static" | "tier2_jina" | "blocked_ssrf" | "failed";
  title?: string;
  rawLength: number;
  content: string;
  durationMs: number;
}

export interface UrlReaderOptions {
  llmClient?: FallbackLlmClient;
  dnsLookup?: DnsLookupFn;
  fetchImpl?: typeof fetch;
  tier1TimeoutMs?: number;
  tier2TimeoutMs?: number;
}

/**
 * 从消息文本中提取 http/https 链接（剥离末尾中文标点/括号），去重后最多返回 2 个。
 */
export function extractUrls(text: string, maxUrls = MAX_URLS_PER_TURN): string[] {
  const matches = text.match(URL_RE) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of matches) {
    let cleaned = raw.trim();
    while (TRAILING_PUNCT_RE.test(cleaned)) {
      cleaned = cleaned.replace(TRAILING_PUNCT_RE, "");
    }
    if (!cleaned || seen.has(cleaned)) continue;
    try {
      const u = new URL(cleaned);
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
      seen.add(cleaned);
      out.push(cleaned);
      if (out.length >= maxUrls) break;
    } catch {
      // Ignore malformed URLs
    }
  }
  return out;
}

/**
 * 严格判断 IP 是否为回环/私网/链路本地/保留地址（防 SSRF）。
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, "").toLowerCase();
  if (!ip) return true;

  // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1)
  if (ip.startsWith("::ffff:")) {
    return isPrivateOrReservedIp(ip.slice(7));
  }

  const ver = net.isIP(ip);
  if (ver === 4) {
    const parts = ip.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true;                            // 0.0.0.0/8
    if (a === 10) return true;                           // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true;   // 100.64.0.0/10 CGNAT
    if (a === 127) return true;                          // 127.0.0.0/8
    if (a === 169 && b === 254) return true;             // 169.254.0.0/16 metadata/link-local
    if (a === 172 && b >= 16 && b <= 31) return true;    // 172.16.0.0/12
    if (a === 192 && b === 168) return true;             // 192.168.0.0/16
    if (a >= 224) return true;                           // multicast / reserved
    return false;
  }

  if (ver === 6) {
    if (ip === "::" || ip === "::1") return true;
    if (ip.startsWith("fc") || ip.startsWith("fd")) return true; // fc00::/7 ULA
    if (/^fe[89ab]/.test(ip)) return true;                       // fe80::/10 link-local
    if (ip.startsWith("ff")) return true;                        // multicast
    return false;
  }

  return true;
}

/**
 * 校验 URL 安全性（协议 + hostname + DNS 解析全量公网校验）。
 */
export async function validatePublicUrl(
  rawUrl: string,
  dnsLookup: DnsLookupFn = (h) => dns.lookup(h, { all: true }),
): Promise<{ safe: boolean; reason?: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { safe: false, reason: "invalid_url" };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { safe: false, reason: "forbidden_protocol" };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !hostname ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    return { safe: false, reason: "forbidden_hostname" };
  }

  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      return { safe: false, reason: "private_ip_literal" };
    }
    return { safe: true };
  }

  try {
    const records = await dnsLookup(hostname);
    if (!records || records.length === 0) {
      return { safe: false, reason: "dns_empty" };
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return { safe: false, reason: `dns_resolved_private_ip:${rec.address}` };
      }
    }
    return { safe: true };
  } catch {
    return { safe: false, reason: "dns_lookup_failed" };
  }
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

export function extractHtmlContent(html: string): { title: string; description: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, " ").trim()) : "";

  const descMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["'][^>]*>/i) ??
    html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["'][^>]*>/i);
  const description = descMatch ? decodeHtmlEntities(descMatch[1].replace(/\s+/g, " ").trim()) : "";

  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|nav|header|footer)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  const text = decodeHtmlEntities(stripped).replace(/\s+/g, " ").trim();

  return { title, description, text };
}

async function readResponseWithLimit(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    const txt = await res.text();
    return txt.slice(0, maxBytes);
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remain = maxBytes - total;
      if (remain <= 0) break;
      chunks.push(value.byteLength > remain ? value.subarray(0, remain) : value);
      total += Math.min(value.byteLength, remain);
      if (total >= maxBytes) break;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Owner 私聊自动读网页引擎（100% 仅限 owner_private）：
 * - 严格 SSRF 防护（硬拦截私网/回环/元数据地址）
 * - Tier 1 直抓静态 HTML（8s / <= 1.5MB）
 * - Tier 2 SPA 空壳自动兜底 r.jina.ai（15s / 前 12,000 字）
 * - DeepSeek 浓缩为 <= 800 字客观要点块（用完即焚，绝不污染长期记忆）
 */
export class UrlReader {
  private readonly llmClient?: FallbackLlmClient;
  private readonly dnsLookup: DnsLookupFn;
  private readonly fetchImpl: typeof fetch;
  private readonly tier1TimeoutMs: number;
  private readonly tier2TimeoutMs: number;

  constructor(options: UrlReaderOptions = {}) {
    this.llmClient = options.llmClient;
    this.dnsLookup = options.dnsLookup ?? ((h) => dns.lookup(h, { all: true }));
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.tier1TimeoutMs = options.tier1TimeoutMs ?? TIER1_TIMEOUT_MS;
    this.tier2TimeoutMs = options.tier2TimeoutMs ?? TIER2_TIMEOUT_MS;
  }

  public async fetchSingleUrl(url: string): Promise<UrlReadSingleResult> {
    const t0 = performance.now();
    const safety = await validatePublicUrl(url, this.dnsLookup);
    if (!safety.safe) {
      return {
        url,
        ok: false,
        tier: "blocked_ssrf",
        rawLength: 0,
        content: `[网页读取失败：该链接指向受限地址（${safety.reason}），已拦截]`,
        durationMs: Math.round(performance.now() - t0),
      };
    }

    // Tier 1: 直抓静态 HTML
    try {
      const ctrl1 = new AbortController();
      const timer1 = setTimeout(() => ctrl1.abort(), this.tier1TimeoutMs);
      try {
        const res1 = await this.fetchImpl(url, {
          headers: { "user-agent": BROWSER_UA, accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8" },
          redirect: "follow",
          signal: ctrl1.signal,
        });
        const ct = (res1.headers.get("content-type") ?? "").toLowerCase();
        if (res1.ok && (ct.includes("text/") || ct.includes("html") || ct.includes("json") || ct === "")) {
          const rawBody = await readResponseWithLimit(res1, TIER1_MAX_BYTES);
          const extracted = ct.includes("html") || rawBody.includes("<html") || rawBody.includes("<body")
            ? extractHtmlContent(rawBody)
            : { title: "", description: "", text: rawBody.trim() };

          if (extracted.text.length >= TIER1_MIN_TEXT_CHARS) {
            const combined = [
              extracted.title ? `标题：${extracted.title}` : "",
              extracted.description ? `简介：${extracted.description}` : "",
              extracted.text,
            ]
              .filter(Boolean)
              .join("\n")
              .slice(0, TIER2_MAX_CHARS);
            return {
              url,
              ok: true,
              tier: "tier1_static",
              title: extracted.title,
              rawLength: combined.length,
              content: combined,
              durationMs: Math.round(performance.now() - t0),
            };
          }
        }
      } finally {
        clearTimeout(timer1);
      }
    } catch {
      // 转入 Tier 2 SPA 兜底
    }

    // Tier 2a: SPA 动态渲染兜底（https://r.jina.ai/<原始URL>，支持可选 JINA_API_KEY）
    try {
      const ctrl2 = new AbortController();
      const timer2 = setTimeout(() => ctrl2.abort(), this.tier2TimeoutMs);
      try {
        const jinaUrl = `https://r.jina.ai/${url}`;
        const jinaHeaders: Record<string, string> = {
          "user-agent": BROWSER_UA,
          accept: "text/plain, text/markdown;q=0.9, */*;q=0.8",
        };
        const jinaKey = process.env.JINA_API_KEY?.trim();
        if (jinaKey) {
          jinaHeaders.authorization = `Bearer ${jinaKey}`;
        }
        const res2 = await this.fetchImpl(jinaUrl, {
          headers: jinaHeaders,
          signal: ctrl2.signal,
        });
        if (res2.ok) {
          const md = (await readResponseWithLimit(res2, TIER1_MAX_BYTES)).trim();
          if (md.length >= 60) {
            const trimmed = md.slice(0, TIER2_MAX_CHARS);
            return {
              url,
              ok: true,
              tier: "tier2_jina",
              rawLength: trimmed.length,
              content: trimmed,
              durationMs: Math.round(performance.now() - t0),
            };
          }
        }
      } finally {
        clearTimeout(timer2);
      }
    } catch {
      // 转入 Tier 2b markdown.new 浏览器渲染兜底
    }

    // Tier 2b: 云端无头浏览器兜底（POST https://markdown.new/ method=browser，绕过部分机房 ASN 限制）
    try {
      const ctrl3 = new AbortController();
      const timer3 = setTimeout(() => ctrl3.abort(), this.tier2TimeoutMs);
      try {
        const res3 = await this.fetchImpl("https://markdown.new/", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "user-agent": BROWSER_UA,
          },
          body: JSON.stringify({ url, method: "browser" }),
          signal: ctrl3.signal,
        });
        if (res3.ok) {
          const rawJson = await readResponseWithLimit(res3, TIER1_MAX_BYTES);
          const parsed = JSON.parse(rawJson) as {
            success?: boolean;
            title?: string;
            content?: string;
          };
          const md = (parsed.content ?? "").trim();
          if (parsed.success && md.length >= 60) {
            const trimmed = md.slice(0, TIER2_MAX_CHARS);
            return {
              url,
              ok: true,
              tier: "tier2_jina",
              title: parsed.title,
              rawLength: trimmed.length,
              content: trimmed,
              durationMs: Math.round(performance.now() - t0),
            };
          }
        }
      } finally {
        clearTimeout(timer3);
      }
    } catch {
      // 全部兜底均失败
    }

    return {
      url,
      ok: false,
      tier: "failed",
      rawLength: 0,
      content: "[网页读取失败：该链接暂时无法打开或需要登录，请自然告诉对方网页打不开]",
      durationMs: Math.round(performance.now() - t0),
    };
  }

  /**
   * 仅限 owner_private 作用域：提取消息中最多 2 个链接，抓取并用 DeepSeek 浓缩为 <= 800 字客观要点块。
   */
  public async readUrlsForTurn(
    scope: MessageScope,
    userMessage: string,
  ): Promise<{ reference: string | null; results: UrlReadSingleResult[] }> {
    if (scope !== "owner_private") {
      return { reference: null, results: [] };
    }
    const urls = extractUrls(userMessage, MAX_URLS_PER_TURN);
    if (urls.length === 0) {
      return { reference: null, results: [] };
    }

    const results: UrlReadSingleResult[] = [];
    for (const u of urls) {
      results.push(await this.fetchSingleUrl(u));
    }

    const okResults = results.filter((r) => r.ok);
    if (okResults.length === 0) {
      const firstErr = results[0]?.content ?? "[网页读取失败：该链接暂时无法打开或需要登录，请自然告诉对方网页打不开]";
      return { reference: firstErr, results };
    }

    const mergedRaw = okResults
      .map((r, idx) => `【网页 ${idx + 1}：${r.url}】\n${r.content.slice(0, 6000)}`)
      .join("\n\n");

    let condensed = mergedRaw.slice(0, SUMMARY_MAX_CHARS);
    if (this.llmClient) {
      try {
        const prompt =
          `请结合用户的消息，把下面抓取到的网页内容客观浓缩为不超过 750 字的清晰要点摘要（保留关键标题、数字统计、评分偏好、代表作品/列表亮点等事实信息，纯文本，禁 Markdown 粗体 **）：\n\n` +
          `【用户消息】\n${userMessage}\n\n` +
          `【网页正文】\n${mergedRaw}`;
        const out = await this.llmClient.completeText(prompt, {
          taskType: "url_summary",
          scope,
        });
        if (out.trim()) {
          condensed = out.replace(/\*\*([^*]+)\*\*/g, "$1").trim().slice(0, SUMMARY_MAX_CHARS);
        }
      } catch {
        condensed = mergedRaw.slice(0, SUMMARY_MAX_CHARS);
      }
    }

    return { reference: condensed, results };
  }
}
