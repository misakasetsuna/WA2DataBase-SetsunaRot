import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildDeltaPrompt, buildFullPrompt, estimateTokens } from "../src/prompt/promptBuilder.js";
import { Wa2BotRuntime } from "../src/runtime.js";
import {
  UrlReader,
  extractUrls,
  isPrivateOrReservedIp,
  validatePublicUrl,
} from "../src/tools/urlReader.js";
import { LocalMockTransport } from "../src/transport/localMockTransport.js";

const SMOKE_KB_PATH = "../wa2-kb/cache/smoke_pilot.sqlite";
const OWNER_QQ = "100000001";

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Step 4F：Owner 私聊自动读网页 (UrlReader) 与现实生活优先人设", () => {
  it("1. 提取 URL、剥离末尾中文标点/括号，去重后单轮最多 2 个", () => {
    const text =
      "快看看我的年度报告（https://wrapped.bgmstat.us/2026/?user=100001），还有 https://example.com/a。重复一次 https://example.com/a，第三个 https://example.com/b！";
    const urls = extractUrls(text);
    expect(urls).toEqual([
      "https://wrapped.bgmstat.us/2026/?user=100001",
      "https://example.com/a",
    ]);
  });

  it("2. 严格 SSRF 拦截：回环、私网、元数据、IPv6 本地地址全部硬拒绝", async () => {
    const blockedUrls = [
      "http://127.0.0.1:33181/api/v1/health",
      "http://localhost:8080/admin",
      "http://192.168.1.1/",
      "http://10.0.0.1/secret",
      "http://172.16.5.4/internal",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]:3000/",
      "http://mybox.local/status",
      "http://service.internal/api",
      "file:///etc/passwd",
    ];
    for (const u of blockedUrls) {
      const res = await validatePublicUrl(u);
      expect(res.safe, `should block ${u}`).toBe(false);
    }

    // DNS 解析返回内网 IP 时也硬拦截
    const dnsRebind = await validatePublicUrl("https://evil.example.com", async () => [
      { address: "127.0.0.1", family: 4 },
    ]);
    expect(dnsRebind.safe).toBe(false);
    expect(isPrivateOrReservedIp("::ffff:10.0.0.5")).toBe(true);
    expect(isPrivateOrReservedIp("93.184.216.34")).toBe(false);
  });

  it("3. Tier 1 静态页提取 + Tier 2 SPA 自动兜底 r.jina.ai + 两级失败平滑降级", async () => {
    const publicDns = async () => [{ address: "93.184.216.34", family: 4 }];
    const longBody = "这是一篇详细介绍2026年冬季新番推荐与音乐评析的深度文章。".repeat(12);

    // 3a) Tier 1 静态页直接成功
    const readerTier1 = new UrlReader({
      dnsLookup: publicDns,
      fetchImpl: (async () =>
        new Response(
          `<html><head><title>冬日新番志</title><meta name="description" content="年度番剧总结"></head><body><script>evil()</script><p>${longBody}</p></body></html>`,
          { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
        )) as typeof fetch,
      llmClient: {
        async completeText() {
          return "冬日新番志：总结了2026年冬季新番推荐与音乐评析。";
        },
      },
    });
    const r1 = await readerTier1.readUrlsForTurn("owner_private", "帮我看 https://blog.example.com/post");
    expect(r1.results[0].tier).toBe("tier1_static");
    expect(r1.reference).toContain("冬日新番志");

    // 3b) Tier 1 返回 SPA 空壳 (<150字) -> 自动走 Tier 2 r.jina.ai
    const calledUrls: string[] = [];
    const readerTier2 = new UrlReader({
      dnsLookup: publicDns,
      fetchImpl: (async (input: string | URL | Request) => {
        const u = String(input);
        calledUrls.push(u);
        if (u.startsWith("https://r.jina.ai/")) {
          return new Response(
            "# Bangumi 2026 Wrapped\n今年共看了 68 部动画，平均评分 7.8，年度最爱包括《白色相簿2》与《轻音少女》。",
            { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } },
          );
        }
        return new Response("<html><body><div id='root'></div></body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      }) as typeof fetch,
      llmClient: {
        async completeText(p) {
          expect(p).toContain("68 部动画");
          return "Bangumi 2026 年度报告：共看 68 部动画，均分 7.8。";
        },
      },
    });
    const r2 = await readerTier2.readUrlsForTurn(
      "owner_private",
      "看下我的年度报告 https://wrapped.bgmstat.us/2026/?user=100001",
    );
    expect(r2.results[0].tier).toBe("tier2_jina");
    expect(calledUrls[1]).toBe("https://r.jina.ai/https://wrapped.bgmstat.us/2026/?user=100001");
    expect(r2.reference).toContain("68 部动画");

    // 3c) 两级均失败 -> 返回清晰降级提示，不抛异常
    const readerFail = new UrlReader({
      dnsLookup: publicDns,
      fetchImpl: (async () => new Response("Forbidden", { status: 403 })) as typeof fetch,
    });
    const r3 = await readerFail.readUrlsForTurn("owner_private", "https://locked.example.com/private");
    expect(r3.results[0].tier).toBe("failed");
    expect(r3.reference).toContain("网页读取失败");
  });

  it("4. group_rp 物理禁用读网页 + buildDeltaPrompt 注入网页摘要 + 控制台热开关 url_reader_enabled + 现实生活人设", async () => {
    const spyFetch = vi.fn();
    const reader = new UrlReader({ fetchImpl: spyFetch as unknown as typeof fetch });
    const grpRes = await reader.readUrlsForTurn("group_rp", "大家看 https://example.com/abc");
    expect(grpRes.reference).toBeNull();
    expect(spyFetch).not.toHaveBeenCalled();

    // buildDeltaPrompt 携带网页摘要块
    const delta = buildDeltaPrompt({
      scope: "owner_private",
      nowMs: Date.now(),
      currentUserMessage: "看下这个报告",
      targetEmotion: "温馨",
      newLorebookEntries: [],
      newScenes: [],
      urlReference: "Bangumi 2026：共看 68 部番，最爱恋爱与音乐题材。",
    });
    expect(delta.prompt).toContain("[对方发来的网页内容摘要（仅本轮参考）]");
    expect(delta.prompt).toContain("共看 68 部番");

    // 验证私聊人设底座包含现实生活优先指引且仍在 <= 500 Tokens 内
    const full = buildFullPrompt({
      scope: "owner_private",
      nowMs: Date.now(),
      currentUserMessage: "今天刚看完一部新番",
      targetEmotion: "日常",
      canonAnchors: [],
      profileFacts: [],
      memoryCards: [],
      lorebookEntries: [],
      scenes: [],
      stickySlots: [],
      styleLines: [],
      recentTurns: [],
    });
    expect(full.prompt).toContain("现实生活优先");
    expect(full.blockTokens.personaAndCanon).toBeLessThanOrEqual(500);
    expect(estimateTokens(full.prompt)).toBeLessThanOrEqual(8000);

    // 验证 PUT /api/v1/settings 热开关 owner_tools.url_reader_enabled
    const tempDir = makeTempDir("wa2-url-cfg-");
    const cfgPath = path.join(tempDir, "config.yaml");
    fs.writeFileSync(
      cfgPath,
      `owner_qq: "${OWNER_QQ}"
kb_sqlite_path: "${SMOKE_KB_PATH}"
state_db_path: "${path.join(tempDir, "wa2_state.sqlite").replace(/\\/g, "/")}"
transport:
  mode: "local_mock"
web:
  enabled: true
  host: "127.0.0.1"
  port: 0
  auth_token: "tok-4f"
  login_password: "pwd-4f"
  backup_latest_path: "${path.join(tempDir, "bak.tar.gz").replace(/\\/g, "/")}"
agy:
  mode: "mock"
  empty_cwd: "${path.join(tempDir, "empty").replace(/\\/g, "/")}"
`,
      "utf8",
    );
    const runtime = new Wa2BotRuntime(
      { configPath: cfgPath },
      { transport: new LocalMockTransport(), deliveryDelayScale: 0 },
    );
    await runtime.start();
    const base = `http://127.0.0.1:${runtime.diaryWebServer!.getBoundPort()}`;
    try {
      const res = await fetch(`${base}/api/v1/settings`, {
        method: "PUT",
        headers: { authorization: "Bearer tok-4f", "content-type": "application/json" },
        body: JSON.stringify({ owner_tools: { url_reader_enabled: false } }),
      });
      expect(res.status).toBe(200);
      const data = (await res.json()) as { settings: { owner_tools: { url_reader_enabled: boolean } } };
      expect(data.settings.owner_tools.url_reader_enabled).toBe(false);
    } finally {
      await runtime.stop();
    }
  });
});
