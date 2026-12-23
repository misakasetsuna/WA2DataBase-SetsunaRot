import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { StateDb } from "../src/db/stateDb.js";
import {
  KV_LAST_PROFILE_CONSOLIDATE,
  MemoryCompressor,
  OpenAiCompatMemoryLlmClient,
} from "../src/memory/memoryCompressor.js";
import { buildDeltaPrompt, buildFullPrompt } from "../src/prompt/promptBuilder.js";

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

describe("Step 4K: 跨月/跨年长时记忆升级（接通压卡 LLM + 跨期话题回忆 + 每周画像整理）", () => {
  it("1. OpenAiCompatMemoryLlmClient 正常 JSON 压卡与提炼 profileFacts + 异常安全降级 fallbackSummary", async () => {
    const tempDir = makeTempDir("wa2-step4k-llm-");
    const stateDb = new StateDb(path.join(tempDir, "state.sqlite"));

    const mockFetchOk: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary:
                    "对方分享了自己正在读软件工程大三，准备明年申请东京的交换生项目，并和雪菜约定考完期末去吃一顿寿喜烧庆祝。",
                  tags: ["东京交换生", "期末考试", "寿喜烧", "日常对话"],
                  importance: 86,
                  profileFacts: [
                    { category: "身份", fact_text: "软件工程专业在读大学生", weight: 80 },
                    { category: "长期目标", fact_text: "计划明年申请东京交换生项目", weight: 82 },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const clientOk = new OpenAiCompatMemoryLlmClient({
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "mock-key",
      model: "deepseek-chat",
      fetchImpl: mockFetchOk,
    });

    const compressor = new MemoryCompressor({
      stateDb,
      llmClient: clientOk,
      windowTurns: 2,
      compressThresholdTurns: 2,
    });

    const baseMs = Date.parse("2026-12-17T10:00:00.000Z");
    for (let i = 0; i < 6; i += 1) {
      stateDb.insertRpTurn({
        scope: "owner_private",
        logic_date: "2026-12-17",
        role: i % 2 === 0 ? "user" : "assistant",
        content: i % 2 === 0 ? `我在准备东京交换生申请第 ${i} 句` : `雪菜替你加油第 ${i} 句`,
        created_at: new Date(baseMs + i * 1000).toISOString(),
      });
    }

    const res = await compressor.compressIfNeeded("owner_private", baseMs + 10_000);
    expect(res.compressed).toBe(true);
    expect(res.cardId).toBeGreaterThan(0);

    const cards = stateDb.getRecentMemoryCards(5);
    expect(cards).toHaveLength(1);
    expect(cards[0].summary).toContain("东京的交换生项目");
    expect(cards[0].tags_json).toContain("东京交换生");
    // 过滤空泛标签
    expect(cards[0].tags_json).not.toContain("日常对话");

    const facts = stateDb.listProfileFacts(10);
    expect(facts.map((f) => f.fact_text)).toContain("软件工程专业在读大学生");
    expect(facts.map((f) => f.fact_text)).toContain("计划明年申请东京交换生项目");

    // 异常降级到 fallbackSummary，不抛出异常
    const clientFail = new OpenAiCompatMemoryLlmClient({
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "mock-key",
      model: "deepseek-chat",
      fetchImpl: async () => new Response("Internal Error", { status: 500 }),
    });
    const compFail = new MemoryCompressor({
      stateDb,
      llmClient: clientFail,
      windowTurns: 1,
      compressThresholdTurns: 1,
    });
    const resFail = await compFail.compressIfNeeded("owner_private", baseMs + 20_000, { force: true });
    expect(resFail.compressed).toBe(true);
    const allCards = stateDb.getRecentMemoryCards(5);
    expect(allCards.length).toBe(2);
    expect(allCards.some((c) => c.summary.includes("与对方聊了关于"))).toBe(true);

    stateDb.close();
  });

  it("2. StateDb.searchMemoryCards 与 searchDiaries：跨月精准命中、停用词过滤与 exclude 去重", () => {
    const tempDir = makeTempDir("wa2-step4k-search-");
    const stateDb = new StateDb(path.join(tempDir, "state.sqlite"));

    const id1 = stateDb.insertMemoryCard({
      logic_date: "2026-08-12",
      summary: "暑假去京都岚山逛竹林，还买了抹茶冰淇淋和纪念品。",
      tags: ["京都", "岚山", "抹茶"],
      importance: 85,
    });
    const id2 = stateDb.insertMemoryCard({
      logic_date: "2026-10-05",
      summary: "在宿舍折腾了一整晚 Linux 内核编译，最后成功跑起来。",
      tags: ["Linux", "内核编译"],
      importance: 70,
    });
    const id3 = stateDb.insertMemoryCard({
      logic_date: "2026-12-16",
      summary: "最近又想起京都的抹茶甜点，想明年再去一次。",
      tags: ["京都", "抹茶"],
      importance: 60,
    });

    stateDb.upsertDiary({
      logic_date: "2026-08-12",
      title: "2026-08-12 京都旅行日记",
      mood_tag: "开心",
      has_nightmare: false,
      content_md: "# 2026-08-12 京都旅行日记\n\n今天去了岚山竹林，抹茶超好吃。\n",
      append_count: 0,
    });
    stateDb.upsertDiary({
      logic_date: "2026-12-17",
      title: "2026-12-17 雪菜的日记",
      mood_tag: "温暖",
      has_nightmare: false,
      content_md: "# 2026-12-17 雪菜的日记\n\n今天又聊到京都旅行。\n",
      append_count: 0,
    });

    // 纯停用词与单字 -> 直接返回空数组
    expect(stateDb.searchMemoryCards(["今天", "刚才", "这个", "一下", "啊"])).toEqual([]);
    expect(stateDb.searchDiaries(["今天", "什么", "觉得"])).toEqual([]);

    // 跨月检索 + excludeIds 排除近期卡 id3
    const cardHits = stateDb.searchMemoryCards(["今天", "京都", "岚山"], {
      excludeIds: [id3],
      limit: 3,
    });
    expect(cardHits.map((c) => c.card_id)).toEqual([id1]);
    expect(cardHits.map((c) => c.card_id)).not.toContain(id2);
    expect(cardHits.map((c) => c.card_id)).not.toContain(id3);

    // 日记跨月检索 + excludeDates 排除当日
    const diaryHits = stateDb.searchDiaries(["京都", "岚山"], {
      excludeDates: ["2026-12-17"],
      limit: 2,
    });
    expect(diaryHits.map((d) => d.logic_date)).toEqual(["2026-08-12"]);

    stateDb.close();
  });

  it("3. buildFullPrompt & buildDeltaPrompt 正确注入【相关过往回忆】，group_rp 100% 隐私隔离", () => {
    const nowMs = Date.parse("2026-12-17T14:00:00.000Z");
    const facts = Array.from({ length: 18 }, (_, i) => ({
      fact_id: i + 1,
      category: "偏好",
      fact_text: `长期偏好事实_${i + 1}`,
      weight: 80 - i,
      updated_at: "2026-12-17T00:00:00.000Z",
    }));
    const recalled = [
      { logic_date: "2026-08-12", text: "暑假去京都岚山逛竹林吃了抹茶。", source: "card" as const },
      { logic_date: "2026-09-01", text: "开学第一天选修了编译原理。", source: "diary" as const },
    ];

    const fullPriv = buildFullPrompt({
      scope: "owner_private",
      nowMs,
      currentUserMessage: "你还记得暑假去京都的事吗？",
      targetEmotion: "温馨",
      canonAnchors: [],
      profileFacts: facts,
      memoryCards: [],
      recalledMemories: recalled,
      lorebookEntries: [],
      scenes: [],
      stickySlots: [],
      styleLines: [],
      recentTurns: [],
    });
    expect(fullPriv.prompt).toContain("长期偏好事实_18");
    expect(fullPriv.prompt).toContain("【相关过往回忆】");
    expect(fullPriv.prompt).toContain("(2026-08-12) 暑假去京都岚山逛竹林吃了抹茶。");
    expect(fullPriv.prompt).toContain("(2026-09-01 日记) 开学第一天选修了编译原理。");

    const deltaPriv = buildDeltaPrompt({
      scope: "owner_private",
      nowMs,
      currentUserMessage: "京都那次真好玩",
      targetEmotion: "温馨",
      newLorebookEntries: [],
      newScenes: [],
      recalledMemories: recalled,
    });
    expect(deltaPriv.prompt).toContain("【相关过往回忆】");
    expect(deltaPriv.prompt).toContain("京都岚山");

    // group_rp 100% 隐私隔离：即使传入 Owner 数据也绝对不输出
    const fullGrp = buildFullPrompt({
      scope: "group_rp",
      nowMs,
      currentUserMessage: "群友聊京都",
      targetEmotion: "日常",
      canonAnchors: [],
      profileFacts: facts,
      memoryCards: [
        {
          card_id: 1,
          logic_date: "2026-12-16",
          summary: "Owner 私密记忆",
          tags_json: "[]",
          importance: 90,
          created_at: "2026-12-16T00:00:00.000Z",
        },
      ],
      recalledMemories: recalled,
      lorebookEntries: [],
      scenes: [],
      stickySlots: [],
      styleLines: [],
      recentTurns: [],
    });
    expect(fullGrp.prompt).not.toContain("长期偏好事实_1");
    expect(fullGrp.prompt).not.toContain("Owner 私密记忆");
    expect(fullGrp.prompt).not.toContain("【相关过往回忆】");
    expect(fullGrp.prompt).not.toContain("京都岚山");

    const deltaGrp = buildDeltaPrompt({
      scope: "group_rp",
      nowMs,
      currentUserMessage: "群友聊京都",
      targetEmotion: "日常",
      newLorebookEntries: [],
      newScenes: [],
      recalledMemories: recalled,
    });
    expect(deltaGrp.prompt).not.toContain("【相关过往回忆】");
    expect(deltaGrp.prompt).not.toContain("京都岚山");
  });

  it("4. consolidateProfileFactsIfNeeded：合并去重、清理过时近况、严格保留 weight>=90 置顶项、LLM 异常原表无损", async () => {
    const tempDir = makeTempDir("wa2-step4k-consolidate-");
    const stateDb = new StateDb(path.join(tempDir, "state.sqlite"));
    const nowMs = Date.parse("2026-12-17T14:00:00.000Z");

    // 插入 2 条置顶核心事实 (weight >= 90) + 14 条普通/重复/过时事实
    stateDb.upsertProfileFact({ category: "身份", fact_text: "手动置顶核心事实A", weight: 95 });
    stateDb.upsertProfileFact({ category: "重要关系", fact_text: "手动置顶核心事实B", weight: 90 });
    for (let i = 1; i <= 14; i += 1) {
      stateDb.upsertProfileFact({
        category: i <= 7 ? "偏好" : "近期大事",
        fact_text: i <= 7 ? `重复偏好_${i}` : `三个月前的一次性琐事_${i}`,
        weight: 60,
      });
    }
    expect(stateDb.listProfileFacts(100)).toHaveLength(16);

    // (a) LLM 抛出异常 -> 原表 100% 无损
    const failComp = new MemoryCompressor({
      stateDb,
      llmClient: {
        async compressTurns() {
          throw new Error("unused");
        },
        async consolidateProfileFacts() {
          throw new Error("DeepSeek timeout");
        },
      },
    });
    const failRes = await failComp.consolidateProfileFactsIfNeeded(nowMs);
    expect(failRes.consolidated).toBe(false);
    expect(stateDb.listProfileFacts(100)).toHaveLength(16);

    // (b) 正常整理：即使 LLM 返回列表中漏掉置顶条目，weight >= 90 的置顶项仍必须完好保留
    const okComp = new MemoryCompressor({
      stateDb,
      llmClient: {
        async compressTurns() {
          throw new Error("unused");
        },
        async consolidateProfileFacts() {
          return [
            { category: "偏好", fact_text: "合并后的核心偏好（喜欢白学与咖啡）", weight: 78 },
            { category: "长期目标", fact_text: "准备明年申请东京交换生", weight: 80 },
          ];
        },
      },
    });
    const okRes = await okComp.consolidateProfileFactsIfNeeded(nowMs);
    expect(okRes.consolidated).toBe(true);
    expect(okRes.beforeCount).toBe(16);
    expect(okRes.afterCount).toBe(4); // 2 条置顶 + 2 条合并后非置顶

    const finalFacts = stateDb.listProfileFacts(50);
    const texts = finalFacts.map((f) => f.fact_text);
    expect(texts).toContain("手动置顶核心事实A");
    expect(texts).toContain("手动置顶核心事实B");
    expect(texts).toContain("合并后的核心偏好（喜欢白学与咖啡）");
    expect(texts).toContain("准备明年申请东京交换生");
    expect(texts.some((t) => t.includes("一次性琐事"))).toBe(false);
    expect(stateDb.getKv(KV_LAST_PROFILE_CONSOLIDATE)).toBe(new Date(nowMs).toISOString());

    // (c) 7 天冷却期内再次触发应跳过
    const skipRes = await okComp.consolidateProfileFactsIfNeeded(nowMs + 2 * 24 * 3600_000);
    expect(skipRes.consolidated).toBe(false);

    stateDb.close();
  });
});
