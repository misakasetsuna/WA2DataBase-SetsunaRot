import type { MessageScope } from "../types.js";

export interface WebSearchResultItem {
  title: string;
  snippet: string;
  url?: string;
}

export interface WebSearchClient {
  search(query: string): Promise<WebSearchResultItem[]>;
}

export interface HttpWebSearchClientOptions {
  endpoint: string;
  apiKey?: string;
  timeoutMs?: number;
}

export class HttpWebSearchClient implements WebSearchClient {
  private readonly options: HttpWebSearchClientOptions;

  constructor(options: HttpWebSearchClientOptions) {
    this.options = options;
  }

  public async search(query: string): Promise<WebSearchResultItem[]> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? 8000);
    try {
      const url = `${this.options.endpoint}?q=${encodeURIComponent(query)}`;
      const headers: Record<string, string> = {};
      if (this.options.apiKey) {
        headers.authorization = `Bearer ${this.options.apiKey}`;
      }
      const res = await fetch(url, { headers, signal: controller.signal });
      if (!res.ok) return [];
      const data = (await res.json()) as { results?: WebSearchResultItem[] };
      return Array.isArray(data.results) ? data.results : [];
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }
}

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;|&ensp;|&emsp;/g, " ")
    .replace(/&middot;/g, "·")
    .replace(/&mdash;/g, "—")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, h) => String.fromCharCode(parseInt(h, 16)));
}

function stripHtmlTags(raw: string): string {
  return decodeHtmlEntities(raw.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 解析 Bing 搜索结果 HTML（<li class="b_algo">）。
 */
export function parseBingHtmlResults(html: string, limit = 5): WebSearchResultItem[] {
  const results: WebSearchResultItem[] = [];
  const blockRe = /<li[^>]*class="[^"]*\bb_algo\b[^"]*"[^>]*>([\s\S]*?)<\/li>/gi;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(html)) !== null && results.length < limit) {
    const block = m[1];
    const linkMatch = block.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!linkMatch) continue;
    const url = decodeHtmlEntities(linkMatch[1]).trim();
    const title = stripHtmlTags(linkMatch[2]);
    if (!title) continue;

    let snippet = "";
    const pMatch =
      block.match(/<div[^>]*class="[^"]*\bb_caption\b[^"]*"[^>]*>[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/i) ??
      block.match(/<p[^>]*class="[^"]*\bb_lineclamp\b[^"]*"[^>]*>([\s\S]*?)<\/p>/i) ??
      block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    if (pMatch) {
      snippet = stripHtmlTags(pMatch[1]);
    }
    results.push({ title, snippet: snippet || title, url });
  }
  return results;
}

/**
 * 解析 DuckDuckGo HTML 搜索结果（class="result__a" / "result__snippet"）。
 */
export function parseDuckDuckGoHtmlResults(html: string, limit = 5): WebSearchResultItem[] {
  const results: WebSearchResultItem[] = [];
  const blockRe =
    /<a[^>]*class="[^"]*\bresult__a\b[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>([\s\S]{0,1800}?)(?=<a[^>]*class="[^"]*\bresult__a\b|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(html)) !== null && results.length < limit) {
    const url = decodeHtmlEntities(m[1]).trim();
    const title = stripHtmlTags(m[2]);
    if (!title) continue;
    const tail = m[3] ?? "";
    const snipMatch = tail.match(/class="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/i);
    const snippet = snipMatch ? stripHtmlTags(snipMatch[1]) : "";
    results.push({ title, snippet: snippet || title, url });
  }
  return results;
}

/**
 * 解析 DuckDuckGo Lite 搜索结果（class="result-link" / "result-snippet"）。
 */
export function parseDuckDuckGoLiteResults(html: string, limit = 5): WebSearchResultItem[] {
  const results: WebSearchResultItem[] = [];
  const blockRe =
    /<a[^>]*class="[^"]*\bresult-link\b[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>([\s\S]{0,1800}?)(?=<a[^>]*class="[^"]*\bresult-link\b|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(html)) !== null && results.length < limit) {
    const url = decodeHtmlEntities(m[1]).trim();
    const title = stripHtmlTags(m[2]);
    if (!title) continue;
    const tail = m[3] ?? "";
    const snipMatch = tail.match(/class="[^"]*\bresult-snippet\b[^"]*"[^>]*>([\s\S]*?)<\/td>/i);
    const snippet = snipMatch ? stripHtmlTags(snipMatch[1]) : "";
    results.push({ title, snippet: snippet || title, url });
  }
  return results;
}

export interface DefaultMultiWebSearchOptions {
  tavilyApiKey?: string;
  tavilyApiKeyEnv?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * 生产级多源免 Key 真实联网搜索客户端（零新增 npm 依赖，复用 Node 22 内置 fetch）：
 * - 优先层（可选）：配置 TAVILY_API_KEY 时走 Tavily Search API；
 * - 免 Key 层 1：DuckDuckGo HTML（东京 VPS 实测中文检索精准、无诱饵页）；
 * - 免 Key 层 2：DuckDuckGo Lite 自动回退；
 * - 免 Key 层 3：中文维基百科 API 兜底。
 */
export class DefaultMultiWebSearchClient implements WebSearchClient {
  private readonly tavilyApiKey: string;
  private readonly tavilyApiKeyEnv: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: DefaultMultiWebSearchOptions = {}) {
    this.tavilyApiKey = (options.tavilyApiKey ?? "").trim();
    this.tavilyApiKeyEnv = options.tavilyApiKeyEnv ?? "TAVILY_API_KEY";
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private resolveTavilyKey(): string {
    return this.tavilyApiKey || (process.env[this.tavilyApiKeyEnv] ?? "").trim();
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  public async search(query: string): Promise<WebSearchResultItem[]> {
    const q = query.trim();
    if (!q) return [];

    // 优先层（可选）：Tavily Search API
    const tavilyKey = this.resolveTavilyKey();
    if (tavilyKey) {
      try {
        const res = await this.fetchWithTimeout("https://api.tavily.com/search", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            api_key: tavilyKey,
            query: q,
            max_results: 5,
            search_depth: "basic",
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            results?: Array<{ title?: string; content?: string; url?: string }>;
          };
          const mapped = (data.results ?? [])
            .filter((r) => typeof r.title === "string" && r.title.trim())
            .slice(0, 5)
            .map((r) => ({
              title: r.title!.trim(),
              snippet: String(r.content ?? "").replace(/\s+/g, " ").trim().slice(0, 240),
              url: r.url,
            }));
          if (mapped.length > 0) return mapped;
        }
      } catch {
        // 降级到免 Key 层
      }
    }

    // 免 Key 层 1：DuckDuckGo HTML（东京 VPS 实测中文查询精准返回真实标题与摘要）
    try {
      const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`;
      const res = await this.fetchWithTimeout(ddgUrl, {
        headers: {
          "User-Agent": BROWSER_UA,
          "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
          Accept: "text/html,application/xhtml+xml",
        },
      });
      if (res.ok) {
        const html = await res.text();
        const items = parseDuckDuckGoHtmlResults(html, 5);
        if (items.length > 0) return items;
      }
    } catch {
      // 回退层 2
    }

    // 免 Key 层 2：DuckDuckGo Lite
    try {
      const liteUrl = `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(q)}`;
      const res = await this.fetchWithTimeout(liteUrl, {
        headers: {
          "User-Agent": BROWSER_UA,
          "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
          Accept: "text/html,application/xhtml+xml",
        },
      });
      if (res.ok) {
        const html = await res.text();
        const items = parseDuckDuckGoLiteResults(html, 5);
        if (items.length > 0) return items;
      }
    } catch {
      // 回退层 3
    }

    // 免 Key 层 3：中文维基百科搜索 API 兜底
    try {
      const wikiUrl = `https://zh.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&format=json&srlimit=3`;
      const res = await this.fetchWithTimeout(wikiUrl, {
        headers: { "User-Agent": "wa2-setsuna-bot/1.0" },
      });
      if (res.ok) {
        const data = (await res.json()) as {
          query?: { search?: Array<{ title?: string; snippet?: string }> };
        };
        const mapped = (data.query?.search ?? [])
          .filter((it) => typeof it.title === "string" && it.title.trim())
          .slice(0, 3)
          .map((it) => ({
            title: it.title!.trim(),
            snippet: stripHtmlTags(it.snippet ?? ""),
            url: `https://zh.wikipedia.org/wiki/${encodeURIComponent(it.title!.trim())}`,
          }));
        if (mapped.length > 0) return mapped;
      }
    } catch {
      // 全部源失败返回空数组
    }

    return [];
  }
}

export interface WebSearchTraceEvent {
  query: string;
  hitCount: number;
  durationMs: number;
  reference: string | null;
  ok: boolean;
  error?: string;
}

/**
 * Owner 私聊受控联网：
 * - 100% 仅限 owner_private 作用域；
 * - 将外部搜索结果浓缩为 <= 900 字客观参考块（最多前 5 条）注入本轮 Prompt，用完即焚绝不写库；
 * - 支持可选 onTrace 回调写入 llm_prompt_traces（channel: "router", task_type: "web_search"）。
 */
export class ControlledWebSearch {
  private readonly client?: WebSearchClient;
  private readonly maxChars: number;
  private readonly onTrace?: (ev: WebSearchTraceEvent) => void;

  constructor(
    client?: WebSearchClient,
    maxChars = 900,
    onTrace?: (ev: WebSearchTraceEvent) => void,
  ) {
    this.client = client;
    this.maxChars = maxChars;
    this.onTrace = onTrace;
  }

  public async fetchReference(
    scope: MessageScope,
    query: string,
  ): Promise<string | null> {
    if (scope !== "owner_private") return null;
    const cleaned = query.trim();
    if (!cleaned || !this.client) return null;

    const t0 = performance.now();
    try {
      const items = await this.client.search(cleaned);
      const durationMs = Math.round(performance.now() - t0);
      if (items.length === 0) {
        this.onTrace?.({
          query: cleaned,
          hitCount: 0,
          durationMs,
          reference: null,
          ok: true,
        });
        return null;
      }
      const lines = items
        .slice(0, 5)
        .map((it) => `${it.title}：${it.snippet.replace(/\s+/g, " ").trim()}`);
      const joined = lines.join("\n");
      const reference =
        joined.length > this.maxChars ? joined.slice(0, this.maxChars - 1) + "…" : joined;
      this.onTrace?.({
        query: cleaned,
        hitCount: items.length,
        durationMs,
        reference,
        ok: true,
      });
      return reference;
    } catch (err) {
      const durationMs = Math.round(performance.now() - t0);
      this.onTrace?.({
        query: cleaned,
        hitCount: 0,
        durationMs,
        reference: null,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }
}
