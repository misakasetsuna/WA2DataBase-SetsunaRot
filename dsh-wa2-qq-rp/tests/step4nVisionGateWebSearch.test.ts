import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/config.js";
import { StateDb } from "../src/db/stateDb.js";
import { extractPlainTextForGate, MessageGateway } from "../src/gateway/gateway.js";
import { MediaProcessor, type VisionClient } from "../src/gateway/mediaProcessor.js";
import { ROUTER_SYSTEM_PROMPT } from "../src/pipeline/router.js";
import { buildDeltaPrompt, buildFullPrompt } from "../src/prompt/promptBuilder.js";
import {
  ControlledWebSearch,
  DefaultMultiWebSearchClient,
  parseBingHtmlResults,
  parseDuckDuckGoHtmlResults,
  type WebSearchTraceEvent,
} from "../src/tools/webSearch.js";
import type { IncomingMessage, PluginConfig } from "../src/types.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error on Windows
    }
  }
});

describe("Step 4N: 群聊未唤醒零识图闸门 + 生产级免 Key 多源联网搜索", () => {
  it("1. 白名单群聊未唤醒发图/表情包：visionClient 调用次数严格为 0，RingBuffer 正常存 [图片] 占位；@机器人带图调用 1 次", async () => {
    const tempDir = makeTempDir("wa2-step4n-gate-");
    const stateDb = new StateDb(path.join(tempDir, "state.sqlite"));

    let visionCalls = 0;
    const visionClient: VisionClient = {
      async describeImage() {
        visionCalls += 1;
        return "一只正在打哈欠的橘猫表情包";
      },
    };

    const cfg: PluginConfig = structuredClone(DEFAULT_CONFIG);
    cfg.owner_qq = "100000001";
    cfg.phase4_enabled = true;
    cfg.allowed_groups = ["888888"];
    cfg.gateway.debounce_ms = 100;
    cfg.gateway.max_window_ms = 300;
    cfg.phase4.group_rp_cooldown_sec = 0;

    const mediaProcessor = new MediaProcessor({
      stateDb,
      visionClient,
      visionEnabled: true,
      timeoutMs: 3000,
    });

    const flushedBatches: string[] = [];
    const gateway = new MessageGateway({
      config: cfg,
      stateDb,
      mediaProcessor,
      groupRpCooldownMs: 0,
      handlers: {
        onRpBatch: (b) => {
          flushedBatches.push(b.mergedText);
        },
        onCommand: () => {},
        onQaMessage: () => {},
      },
    });

    const baseNow = Date.parse("2026-12-20T10:00:00.000Z");

    // (a) 未唤醒群聊发图片 + 表情包 -> 严格 0 次 visionClient 调用，RingBuffer 存 [图片] 占位
    const unwokenMsg: IncomingMessage = {
      messageId: "g_img_1",
      chatType: "group",
      groupId: "888888",
      userId: "123456",
      selfId: "999999",
      nickname: "群友甲",
      segments: [
        { type: "text", text: "哈哈看这个图" },
        { type: "image", url: "https://example.com/cat1.png", md5: "md5_unwoken_1" },
        { type: "mface", url: "https://example.com/meme1.gif", md5: "md5_unwoken_2" },
      ],
      timestampMs: baseNow,
    };
    expect(extractPlainTextForGate(unwokenMsg)).toBe("哈哈看这个图 [图片] [图片]");
    const out1 = await gateway.handleIncoming(unwokenMsg);
    expect(out1).toEqual({ status: "buffered", groupId: "888888", reason: "not_woken" });
    expect(visionCalls).toBe(0);
    const ring1 = gateway.groupRingBuffer.getRecent("888888", 5);
    expect(ring1).toHaveLength(1);
    expect(ring1[0].text).toContain("[图片]");

    // (b) @机器人带图片发送 -> 通过唤醒闸门，visionClient 正常调用 1 次，并更新 RingBuffer
    const wokenMsg: IncomingMessage = {
      messageId: "g_img_2",
      chatType: "group",
      groupId: "888888",
      userId: "123456",
      selfId: "999999",
      isMentionBot: true,
      nickname: "群友甲",
      segments: [
        { type: "at", qq: "999999" },
        { type: "text", text: "雪菜你看这只猫" },
        { type: "image", url: "https://example.com/cat2.png", md5: "md5_woken_2" },
      ],
      timestampMs: baseNow + 1000,
    };
    const out2 = await gateway.handleIncoming(wokenMsg);
    expect(out2.status).toBe("rp_queued");
    expect(visionCalls).toBe(1);
    const ring2 = gateway.groupRingBuffer.getRecent("888888", 5);
    expect(ring2[1].text).toContain("橘猫表情包");

    gateway.dispose();
    stateDb.close();
  });

  it("2. ControlledWebSearch：最多拼接 5 条（<=900 字）并触发 web_search trace；group_rp 严格返回 null", async () => {
    const traces: WebSearchTraceEvent[] = [];
    const items = Array.from({ length: 6 }, (_, i) => ({
      title: `搜索结果标题_${i + 1}`,
      snippet: `这是第 ${i + 1} 条关于可灵 4.5 视频生成模型的实测摘要信息。`,
      url: `https://example.com/${i + 1}`,
    }));
    const ws = new ControlledWebSearch(
      {
        async search() {
          return items;
        },
      },
      900,
      (ev) => traces.push(ev),
    );

    // group_rp 物理禁止联网
    expect(await ws.fetchReference("group_rp", "可灵 4.5")).toBeNull();
    expect(traces).toHaveLength(0);

    // owner_private 正常返回前 5 条，<= 900 字，并记录 trace
    const ref = await ws.fetchReference("owner_private", "可灵 4.5");
    expect(ref).not.toBeNull();
    expect(ref!.length).toBeLessThanOrEqual(900);
    expect(ref).toContain("搜索结果标题_1");
    expect(ref).toContain("搜索结果标题_5");
    expect(ref).not.toContain("搜索结果标题_6");
    expect(traces).toHaveLength(1);
    expect(traces[0].query).toBe("可灵 4.5");
    expect(traces[0].hitCount).toBe(6);
    expect(traces[0].ok).toBe(true);

    // buildFullPrompt / buildDeltaPrompt 允许携带超过 400 字（最高 900 字）的 webReference
    const longRef = "可灵新功能介绍：".repeat(80); // > 600 字
    const full = buildFullPrompt({
      scope: "owner_private",
      nowMs: Date.parse("2026-12-20T10:00:00.000Z"),
      currentUserMessage: "可灵4.5怎么样",
      targetEmotion: "日常",
      canonAnchors: [],
      profileFacts: [],
      memoryCards: [],
      lorebookEntries: [],
      scenes: [],
      stickySlots: [],
      styleLines: [],
      recentTurns: [],
      webReference: longRef,
    });
    expect(full.prompt.length).toBeGreaterThan(600);
    expect(full.prompt).toContain(longRef.slice(0, 500));

    const delta = buildDeltaPrompt({
      scope: "owner_private",
      nowMs: Date.parse("2026-12-20T10:00:00.000Z"),
      currentUserMessage: "可灵4.5怎么样",
      targetEmotion: "日常",
      newLorebookEntries: [],
      newScenes: [],
      webReference: longRef,
    });
    expect(delta.prompt).toContain(longRef.slice(0, 500));
  });

  it("3. DefaultMultiWebSearchClient：HTML 解析 + 层 1 失败自动切换层 2 兜底 + Router 主动联网提示", async () => {
    const sampleBingHtml = `
      <ol id="b_results">
        <li class="b_algo">
          <h2><a href="https://klingai.com/news">可灵 AI 视频模型最新更新发布</a></h2>
          <div class="b_caption"><p>快手可灵推出全新视频生成能力，支持更长镜头与物理一致性。</p></div>
        </li>
      </ol>`;
    const bingParsed = parseBingHtmlResults(sampleBingHtml, 5);
    expect(bingParsed).toHaveLength(1);
    expect(bingParsed[0].title).toBe("可灵 AI 视频模型最新更新发布");
    expect(bingParsed[0].snippet).toContain("快手可灵");

    const sampleDdgHtml = `
      <div class="result">
        <a class="result__a" href="https://example.org/kling">可灵 4.5 实测评测</a>
        <a class="result__snippet">运动控制与光影细节明显提升。</a>
      </div>`;
    const ddgParsed = parseDuckDuckGoHtmlResults(sampleDdgHtml, 5);
    expect(ddgParsed).toHaveLength(1);
    expect(ddgParsed[0].title).toBe("可灵 4.5 实测评测");
    expect(ddgParsed[0].snippet).toContain("运动控制");

    // 模拟层 1 (DuckDuckGo HTML) 返回 503 失败 -> 自动无缝回退层 2 (DuckDuckGo Lite)
    const sampleLiteHtml = `
      <table>
        <tr><td><a class="result-link" href="https://example.org/kling-lite">可灵 4.5 实测评测</a></td></tr>
        <tr><td class="result-snippet">运动控制与光影细节明显提升。</td></tr>
      </table>`;
    const visitedUrls: string[] = [];
    const client = new DefaultMultiWebSearchClient({
      tavilyApiKeyEnv: "NON_EXISTENT_TAVILY_ENV_FOR_TEST",
      fetchImpl: async (input) => {
        const url = String(input);
        visitedUrls.push(url);
        if (url.includes("html.duckduckgo.com")) {
          return new Response("Service Unavailable", { status: 503 });
        }
        if (url.includes("lite.duckduckgo.com")) {
          return new Response(sampleLiteHtml, { status: 200 });
        }
        return new Response("{}", { status: 404 });
      },
    });
    const res = await client.search("可灵 4.5");
    expect(visitedUrls.some((u) => u.includes("html.duckduckgo.com"))).toBe(true);
    expect(visitedUrls.some((u) => u.includes("lite.duckduckgo.com"))).toBe(true);
    expect(res).toHaveLength(1);
    expect(res[0].title).toBe("可灵 4.5 实测评测");

    // Router Prompt 包含积极触发联网规则
    expect(ROUTER_SYSTEM_PROMPT).toContain("新发布的 AI 模型");
    expect(ROUTER_SYSTEM_PROMPT).toContain("可灵4.5");
  });
});
