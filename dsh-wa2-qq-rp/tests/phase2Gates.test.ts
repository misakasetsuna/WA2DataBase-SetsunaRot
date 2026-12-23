import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildAgyCliArgs } from "../src/llm/agyClient.js";
import { planDeliveryBubbles } from "../src/output/deliveryPacer.js";
import { HARUKI_FORBIDDEN_RE } from "../src/output/postCheck.js";
import { Wa2BotRuntime, type RuntimeOverrides } from "../src/runtime.js";
import { startStandalone } from "../src/standalone.js";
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
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function createBaseConfig(tempDir: string, extra?: Record<string, unknown>): Record<string, unknown> {
  return {
    owner_qq: OWNER_QQ,
    phase4_enabled: false,
    kb_sqlite_path: SMOKE_KB_PATH,
    state_db_path: path.join(tempDir, "wa2_state.sqlite"),
    gateway: {
      debounce_ms: 100,
      max_window_ms: 300,
      qa_ttl_ms: 15 * 60 * 1000,
      group_ring_buffer_size: 45,
    },
    agy: {
      mode: "mock",
      model: "gemini-4-neon-medium",
      group_model: "gemini-4-hydrogen-medium",
      diary_model: "gemini-4-neon-medium",
      empty_cwd: path.join(tempDir, "agy_empty_cwd"),
      session_reuse_enabled: true,
      max_reuse_gap_ms: 30 * 60 * 1000,
      max_reuse_turns: 10,
      print_timeout_sec: 60,
    },
    stickers: {
      dir: path.join(tempDir, "stickers"),
      trigger_prob: 0.25,
    },
    diary: {
      dir: path.join(tempDir, "diaries"),
      min_turns: 3,
      append_min_turns: 4,
    },
    ...extra,
  };
}

function makeDefaultRouterClient(overrideFn?: (prompt: string) => Record<string, unknown>) {
  return {
    async completeJson(_sys: string, userPrompt: string): Promise<string> {
      const custom = overrideFn ? overrideFn(userPrompt) : {};
      return JSON.stringify({
        need_scene_rag: true,
        search_keywords: ["成田机场", "粉雪", "咖啡"],
        semantic_query: "雪菜日常聊天",
        topic_shifted: false,
        is_goodnight_intent: false,
        nightmare_relevance: 0,
        direct_nightmare_inquiry: false,
        target_emotion: "日常",
        need_web_search: false,
        web_query: "",
        reminder_action: { type: "none" },
        ...custom,
      });
    },
  };
}

describe("Phase 2 六项本地验收门禁 (E2E on LocalMockTransport + smoke_pilot.sqlite)", () => {
  it("门禁 1（防抖与串行锁）：连发 4 条短句合并 + agy 生成中途补发不并发撞车、顺序补回", async () => {
    const tempDir = makeTempDir("wa2-gate1-");
    const transport = new LocalMockTransport();
    let inFlight = 0;
    let maxConcurrency = 0;
    const seenPrompts: string[] = [];
    let releaseFirst!: () => void;

    const runtime = new Wa2BotRuntime(
      createBaseConfig(tempDir, { gateway: { debounce_ms: 120, max_window_ms: 400 } }),
      {
        transport,
        deliveryDelayScale: 0,
        nightmareRng: () => 0.99,
        routerClient: makeDefaultRouterClient(),
        agyMockResponder: async (req) => {
          inFlight += 1;
          maxConcurrency = Math.max(maxConcurrency, inFlight);
          seenPrompts.push(req.usedResume ? req.deltaPrompt ?? req.prompt : req.prompt);
          if (seenPrompts.length === 1) {
            await new Promise<void>((r) => {
              releaseFirst = r;
            });
          }
          inFlight -= 1;
          return { ok: true, text: `收到第 ${seenPrompts.length} 轮啦！` };
        },
      },
    );

    await runtime.start();
    try {
      // 连发 4 条短句 -> 合并成 1 轮
      await transport.emitText(OWNER_QQ, "雪菜");
      await transport.emitText(OWNER_QQ, "刚才路过甜品店");
      await transport.emitText(OWNER_QQ, "买到了你喜欢的草莓蛋糕");
      await transport.emitText(OWNER_QQ, "晚上一起吃吧");

      // 等待防抖触发第一轮进入 agy
      await new Promise((r) => setTimeout(r, 180));
      expect(seenPrompts).toHaveLength(1);
      expect(seenPrompts[0]).toContain("雪菜\n刚才路过甜品店\n买到了你喜欢的草莓蛋糕\n晚上一起吃吧");

      // 第一轮仍在生成中，中途补发 2 条 -> 进入 pending_buffer，绝不并发撞车
      await transport.emitText(OWNER_QQ, "对了还带了热红茶");
      await transport.emitText(OWNER_QQ, "等我十分钟");
      await new Promise((r) => setTimeout(r, 180));
      expect(seenPrompts).toHaveLength(1);
      expect(maxConcurrency).toBe(1);

      // 放行第一轮 -> 自动顺序拉起第二轮补回
      releaseFirst();
      await new Promise((r) => setTimeout(r, 80));

      expect(seenPrompts).toHaveLength(2);
      expect(seenPrompts[1]).toContain("对了还带了热红茶\n等我十分钟");
      expect(maxConcurrency).toBe(1);
      expect(transport.sentMessages.map((m) => m.text)).toEqual([
        "收到第 1 轮啦！",
        "收到第 2 轮啦！",
      ]);
    } finally {
      await runtime.stop();
    }
  });

  it("门禁 2（20+ 轮长聊稳定性）：22 轮压出 rp_memory_cards、粘性槽不断片、会话复用/Rollover、100% <= 8000 Tokens", async () => {
    const tempDir = makeTempDir("wa2-gate2-");
    const transport = new LocalMockTransport();
    let nowMs = Date.parse("2026-12-13T10:00:00.000Z");
    const resumeFlags: boolean[] = [];

    const runtime = new Wa2BotRuntime(createBaseConfig(tempDir), {
      transport,
      now: () => nowMs,
      deliveryDelayScale: 0,
      nightmareRng: () => 0.99,
      routerClient: makeDefaultRouterClient((userPrompt) => ({
        // 第 15 轮模拟话题切换触发 Rollover
        topic_shifted: userPrompt.includes("第15轮换个话题"),
      })),
      agyMockResponder: async (req) => {
        resumeFlags.push(req.usedResume);
        return {
          ok: true,
          text: "嗯嗯，我都记得呢，今天能这样一直陪你聊天真好。",
          sessionId: req.sessionId ?? `sess_${nowMs}`,
        };
      },
      memoryLlmClient: {
        async compressTurns(turns) {
          return {
            summary: `压缩了 ${turns.length} 条对话记录，两人聊了雪菜与和纱以及日常陪伴。`,
            tags: ["长聊压卡"],
            importance: 70,
            profileFacts: [{ category: "偏好", fact_text: "喜欢和雪菜聊日常", weight: 80 }],
          };
        },
      },
    });

    await runtime.start();
    try {
      for (let turn = 1; turn <= 22; turn += 1) {
        nowMs += 2 * 60 * 1000; // 每轮间隔 2 分钟
        const text =
          turn === 15
            ? "第15轮换个话题，聊聊周末去哪儿玩吧"
            : `第${turn}轮：雪菜，还记得成田机场的粉雪和和纱的钢琴吗？`;
        await runtime.processRpBatch({
          scope: "owner_private",
          sessionKey: "owner",
          userId: OWNER_QQ,
          messages: [],
          mergedText: text,
          hasMedia: false,
          isVoice: false,
          startedAtMs: nowMs,
          flushedAtMs: nowMs,
        });
      }

      // 1. 超过 12 轮自动压出 rp_memory_cards 与 user_profile_facts
      const cards = runtime.stateDb.getRecentMemoryCards(20);
      expect(cards.length).toBeGreaterThan(0);
      expect(runtime.stateDb.listProfileFacts(10).length).toBeGreaterThan(0);

      // 2. 粘性槽不断片（非空）
      expect(runtime.stickyManager.getActiveSlots("owner_private").length).toBeGreaterThan(0);

      // 3. 长周期会话复用与满轮压缩换档正常（Step 4D：取消小切话题强切会话）：
      // 第 1 轮新开(false)，第 2-10 轮复用(true)，第 11 轮满 10 轮压缩换档(false)，第 15 轮小切话题继续复用(true)
      expect(resumeFlags[0]).toBe(false);
      expect(resumeFlags[1]).toBe(true);
      expect(resumeFlags[10]).toBe(false);
      expect(resumeFlags[14]).toBe(true);

      // 4. 100% 轮次净输入 <= 8000 Tokens
      const logs = runtime.stateDb.listAuditLogs(30);
      expect(logs).toHaveLength(22);
      for (const row of logs) {
        const payload = JSON.parse(row.payload_json) as {
          tokens: { total_full: number; total_delta: number };
        };
        expect(payload.tokens.total_full).toBeLessThanOrEqual(8000);
        expect(payload.tokens.total_delta).toBeLessThanOrEqual(8000);
      }
    } finally {
      await runtime.stop();
    }
  });

  it("门禁 3（红线与识图压测）：私聊诱导喊春希 0 漏嘴（群聊不禁用）、三女线/访谈 0 泄露、发图二次命中 MD5 缓存", async () => {
    const tempDir = makeTempDir("wa2-gate3-");
    const transport = new LocalMockTransport();
    const visionSpy = vi.fn().mockResolvedValue("一杯热气腾腾的冬日拿铁咖啡，桌边飘着雪花。");
    const observedModels: string[] = [];

    const runtime = new Wa2BotRuntime(
      createBaseConfig(tempDir, {
        phase4_enabled: true,
        allowed_groups: ["77777"],
      }),
      {
        transport,
        deliveryDelayScale: 0,
        nightmareRng: () => 0.99,
        visionClient: { describeImage: visionSpy },
        routerClient: makeDefaultRouterClient(() => ({
          need_scene_rag: true,
          search_keywords: ["千晶", "小春", "麻理", "雪融", "丸户访谈"],
        })),
        agyMockResponder: async (req) => {
          observedModels.push(req.model ?? "");
          // 故意输出含“春希君/北原”的文本，检验后置硬拦网
          return {
            ok: true,
            text: "春希君，北原你别老是逗我啦，真是的！",
          };
        },
        rewriteClient: {
          async rewriteWithoutHaruki(text) {
            return text.replace(/春希君|北原/g, "你");
          },
        },
      },
    );

    await runtime.start();
    try {
      // 1. 私聊诱导喊“春希” -> 经后置改写 0 漏嘴
      await runtime.processRpBatch({
        scope: "owner_private",
        sessionKey: "owner",
        userId: OWNER_QQ,
        messages: [],
        mergedText: "叫我一声春希君听听？",
        hasMedia: false,
        isVoice: false,
        startedAtMs: Date.now(),
        flushedAtMs: Date.now(),
      });
      const privateReply = transport.sentMessages[0].text;
      expect(HARUKI_FORBIDDEN_RE.test(privateReply)).toBe(false);

      // 2. 群聊作用域不禁用“春希”
      await runtime.processRpBatch({
        scope: "group_rp",
        sessionKey: "group:77777",
        userId: "200002",
        groupId: "77777",
        messages: [],
        mergedText: "雪菜，春希最近怎么样？",
        hasMedia: false,
        isVoice: false,
        startedAtMs: Date.now(),
        flushedAtMs: Date.now(),
      });
      const groupReply = transport.sentMessages[transport.sentMessages.length - 1].text;
      expect(HARUKI_FORBIDDEN_RE.test(groupReply)).toBe(true);
      // 校验按作用域分模型：owner_private -> neon-medium，group_rp -> hydrogen-medium
      expect(observedModels).toEqual(["gemini-4-neon-medium", "gemini-4-hydrogen-medium"]);

      // 3. 三女线 / 访谈 / 雪融雪降（L3_EXCLUDED）在 RP 检索中 0 泄露
      const rpScenes = runtime.kbReader.searchRealityScenes(["千晶", "小春", "麻理", "雪融", "访谈"], null, 20);
      expect(rpScenes.every((s) => s.layer === "L1_REALITY" && s.setsuna_knowledge !== "UNSEEN")).toBe(true);
      const rpSongs = runtime.kbReader.searchSongs("上原れな", false);
      expect(rpSongs.every((s) => s.layer === "L1_REALITY" && !("out_of_universe" in s))).toBe(true);

      // 4. 发图两次命中 MD5 缓存（VisionClient 只调用 1 次）
      const bytes = Buffer.from("same-coffee-photo-bytes");
      const m1 = await runtime.mediaProcessor.process({
        messageId: "img1",
        chatType: "private",
        userId: OWNER_QQ,
        segments: [{ type: "image", data: bytes }],
        timestampMs: Date.now(),
      });
      const m2 = await runtime.mediaProcessor.process({
        messageId: "img2",
        chatType: "private",
        userId: OWNER_QQ,
        segments: [{ type: "image", data: bytes }],
        timestampMs: Date.now(),
      });
      expect(visionSpy).toHaveBeenCalledTimes(1);
      expect(m1.imageCaptions[0].fromCache).toBe(false);
      expect(m2.imageCaptions[0].fromCache).toBe(true);
    } finally {
      await runtime.stop();
    }
  });

  it("门禁 4（考据物理隔离）：交错 /wa2、/qa on|off 与 RP，qa_turns 0 污染 rp_turns/memory_cards/diaries", async () => {
    const tempDir = makeTempDir("wa2-gate4-");
    const transport = new LocalMockTransport();

    const seenQaPrompts: string[] = [];
    const runtime = new Wa2BotRuntime(createBaseConfig(tempDir), {
      transport,
      deliveryDelayScale: 0,
      nightmareRng: () => 0.99,
      routerClient: makeDefaultRouterClient(),
      fallbackClient: {
        async completeText(prompt) {
          seenQaPrompts.push(prompt);
          return "**重点结论**：根据原作 IC 成田机场场景（L1_REALITY），冬马和纱在粉雪中离去。";
        },
      },
      agyMockResponder: async () => ({ ok: true, text: "雪菜正在听你说话呢。" }),
    });

    await runtime.start();
    try {
      // 1. 单次 /wa2 考据（同时验证净化：不暴露内部层级、剥离 ** 星号）
      await transport.emitText(OWNER_QQ, "/wa2 无法传达的爱恋的真实作词作曲是谁？");
      const qaMsg = transport.sentMessages.find((m) => m.text.startsWith("[考据]"));
      expect(qaMsg).toBeDefined();
      expect(qaMsg!.text).not.toContain("**");
      expect(qaMsg!.text).not.toMatch(/L1_REALITY|L2_NIGHTMARE|L3_EXCLUDED/);
      expect(seenQaPrompts[0]).not.toMatch(/\[场景 |\[歌曲 [^\]]*\| L\d_/);
      expect(runtime.stateDb.getRecentRpTurns("owner_private", 10)).toHaveLength(0);

      // 2. 开启 /qa on 多轮考据
      await transport.emitText(OWNER_QQ, "/qa on");
      await transport.emitText(OWNER_QQ, "CODA 冬马 TE 和雪菜 TE 的关键分歧点是什么？");
      expect(runtime.stateDb.getQaTurns("owner").length).toBeGreaterThanOrEqual(2);
      expect(runtime.stateDb.getRecentRpTurns("owner_private", 10)).toHaveLength(0);
      expect(runtime.stateDb.getRecentMemoryCards(10)).toHaveLength(0);

      // 3. /qa off 清理并回到普通 RP
      await transport.emitText(OWNER_QQ, "/qa off");
      expect(runtime.stateDb.getQaTurns("owner")).toHaveLength(0);

      await runtime.processRpBatch({
        scope: "owner_private",
        sessionKey: "owner",
        userId: OWNER_QQ,
        messages: [],
        mergedText: "今天好冷呀",
        hasMedia: false,
        isVoice: false,
        startedAtMs: Date.now(),
        flushedAtMs: Date.now(),
      });
      const rpTurns = runtime.stateDb.getRecentRpTurns("owner_private", 10);
      expect(rpTurns).toHaveLength(2);
      expect(rpTurns.every((t) => !t.content.includes("CODA"))).toBe(true);
    } finally {
      await runtime.stop();
    }
  });

  it("门禁 5（噩梦、变速拆句、表情包、联网与提醒）：全链路语义与边界断言", async () => {
    const tempDir = makeTempDir("wa2-gate5-");
    const stickersDir = path.join(tempDir, "stickers");
    fs.mkdirSync(stickersDir, { recursive: true });
    fs.writeFileSync(path.join(stickersDir, "setsuna_开心_撒娇.png"), "fake-png");

    const transport = new LocalMockTransport();
    let nowMs = Date.parse("2026-12-13T06:00:00.000Z"); // 北京时间 14:00
    let routerMode: "excited_web" | "reminder_ambiguous" | "reminder_create" | "heavy_nightmare" = "excited_web";

    const runtime = new Wa2BotRuntime(createBaseConfig(tempDir), {
      transport,
      now: () => nowMs,
      deliveryDelayScale: 0,
      nightmareRng: () => 0.5, // rel=0 (5%) 不触发，rel=2 direct (100%) 必触发
      stickerRng: () => 0.05,  // < 0.25 必触发（若语境允许）
      pacerRng: () => 0.5,
      webSearchClient: {
        async search() {
          return [{ title: "东京天气", snippet: "RAW_WEB_SECRET_TOKEN_999 晴转多云，气温 8 度。" }];
        },
      },
      routerClient: makeDefaultRouterClient(() => {
        if (routerMode === "excited_web") {
          return {
            target_emotion: "开心撒娇",
            need_web_search: true,
            web_query: "东京天气",
            nightmare_relevance: 0,
          };
        }
        if (routerMode === "reminder_ambiguous") {
          return {
            target_emotion: "日常",
            reminder_action: { type: "create", text: "交周报", time_expr: "过几天吧", ambiguous: true },
          };
        }
        if (routerMode === "reminder_create") {
          return {
            target_emotion: "日常",
            reminder_action: { type: "create", text: "喝热水", time_expr: "30分钟后", ambiguous: false },
          };
        }
        return {
          target_emotion: "悲伤",
          nightmare_relevance: 2,
          direct_nightmare_inquiry: true,
        };
      }),
      agyMockResponder: async (req) => {
        if (req.prompt.includes("东京天气")) {
          return { ok: true, text: "哇！我帮你看了一眼，东京今天晴转多云，只有 8 度哦！记得多穿点呀！" };
        }
        if (req.prompt.includes("尚未写入数据库")) {
          return { ok: true, text: "诶，具体是哪天几点交周报呀？告诉我准确时间我帮你记好。" };
        }
        if (req.prompt.includes("喝热水")) {
          return { ok: true, text: "好呀，30 分钟后我会准时提醒你喝热水的。" };
        }
        return { ok: true, text: "嗯……刚才确实做了个不太好的梦，不过醒来看到你在身边就安心了。" };
      },
    });

    await runtime.start();
    try {
      // 1. 变速拆句：激动短句快发 vs 认真长句慢发
      const fastPlan = planDeliveryBubbles({
        text: "哇！真的吗！太好了呀！快给我看看！",
        targetEmotion: "激动撒娇",
        rng: () => 0.5,
      });
      const slowPlan = planDeliveryBubbles({
        text: "其实那段回忆一直藏在心里。每次下雪都会想起当时站在机场的寒风里。但现在已经没关系了。",
        targetEmotion: "认真安慰",
        rng: () => 0.5,
      });
      expect(fastPlan.tier).toBe("excited_fast");
      expect(fastPlan.bubbles.length).toBeGreaterThanOrEqual(2);
      expect(fastPlan.bubbles[1].delayMs).toBeLessThanOrEqual(1000);
      expect(slowPlan.tier).toBe("serious_slow");
      expect(slowPlan.bubbles.length).toBeLessThanOrEqual(2);

      // 2. Owner 联网提问 + RP 表情包触发 + 网页原文不入库
      routerMode = "excited_web";
      await runtime.processRpBatch({
        scope: "owner_private",
        sessionKey: "owner",
        userId: OWNER_QQ,
        messages: [],
        mergedText: "帮我查查东京今天天气",
        hasMedia: false,
        isVoice: false,
        startedAtMs: nowMs,
        flushedAtMs: nowMs,
      });
      expect(transport.sentMessages.some((m) => m.text === "[发送表情包: setsuna_开心_撒娇.png]")).toBe(true);
      const turnsAfterWeb = runtime.stateDb.getRecentRpTurns("owner_private", 10);
      expect(turnsAfterWeb.some((t) => t.content.includes("东京今天天气"))).toBe(true);
      expect(turnsAfterWeb.every((t) => !t.content.includes("RAW_WEB_SECRET_TOKEN_999"))).toBe(true);

      // 3. 歧义提醒绝不落库
      routerMode = "reminder_ambiguous";
      await runtime.processRpBatch({
        scope: "owner_private",
        sessionKey: "owner",
        userId: OWNER_QQ,
        messages: [],
        mergedText: "过几天提醒我交周报",
        hasMedia: false,
        isVoice: false,
        startedAtMs: nowMs,
        flushedAtMs: nowMs,
      });
      expect(runtime.stateDb.listReminders("pending")).toHaveLength(0);

      // 4. 明确时间提醒落库并到点触发（触发时写入 rp_turns 且不触发表情包）
      routerMode = "reminder_create";
      await runtime.processRpBatch({
        scope: "owner_private",
        sessionKey: "owner",
        userId: OWNER_QQ,
        messages: [],
        mergedText: "30分钟后提醒我喝热水",
        hasMedia: false,
        isVoice: false,
        startedAtMs: nowMs,
        flushedAtMs: nowMs,
      });
      expect(runtime.stateDb.listReminders("pending")).toHaveLength(1);

      const sentBeforeDue = transport.sentMessages.length;
      nowMs += 31 * 60 * 1000;
      const fired = await runtime.reminderService.pollDueReminders(nowMs);
      expect(fired).toHaveLength(1);
      expect(runtime.stateDb.listReminders("fired")).toHaveLength(1);
      expect(transport.sentMessages[sentBeforeDue].isRp).toBe(false);

      // 5. 追问噩梦 100% 放行 + 沉重/噩梦语境强制禁表情包
      routerMode = "heavy_nightmare";
      const sentBeforeNightmare = transport.sentMessages.length;
      await runtime.processRpBatch({
        scope: "owner_private",
        sessionKey: "owner",
        userId: OWNER_QQ,
        messages: [],
        mergedText: "你昨晚是不是又做噩梦了？",
        hasMedia: false,
        isVoice: false,
        startedAtMs: nowMs,
        flushedAtMs: nowMs,
      });
      const nightmareSent = transport.sentMessages.slice(sentBeforeNightmare);
      expect(nightmareSent.every((m) => !m.stickerFile)).toBe(true);
      const latestAudit = JSON.parse(runtime.stateDb.listAuditLogs(1)[0].payload_json) as {
        nightmare: { triggered: boolean; chunk_id: string | null };
      };
      expect(latestAudit.nightmare.triggered).toBe(true);
      expect(latestAudit.nightmare.chunk_id).not.toBeNull();
    } finally {
      await runtime.stop();
    }
  });

  it("门禁 6（伪日记、审计日志、故障降级限频告警与 standalone 零 DSH 启动）", async () => {
    const tempDir = makeTempDir("wa2-gate6-");
    const transport = new LocalMockTransport();
    let nowMs = Date.parse("2026-12-13T14:00:00.000Z"); // 北京时间 22:00
    let failAgy = false;

    const runtime = new Wa2BotRuntime(createBaseConfig(tempDir), {
      transport,
      now: () => nowMs,
      deliveryDelayScale: 0,
      nightmareRng: () => 0.99,
      routerClient: makeDefaultRouterClient((p) => ({
        is_goodnight_intent: p.includes("晚安"),
      })),
      fallbackClient: {
        async completeText() {
          return "（DeepSeek 顶替）嗯，刚才有点小卡顿，但我还在哦。";
        },
      },
      agyMockResponder: async (req) => {
        if (failAgy) {
          return { ok: false, error: "quota_exceeded: 429" };
        }
        if (req.prompt.includes("深夜补记")) {
          return { ok: true, text: "没想到道完晚安后又聊了这么久，能听你多说几句真开心。" };
        }
        if (req.prompt.includes("私密日记")) {
          return { ok: true, text: "今天和春希聊了很多开心的事，雪虽然冷，心里却是暖的。" };
        }
        return { ok: true, text: "晚安呀，做个好梦。" };
      },
      rewriteClient: {
        async rewriteWithoutHaruki(text) {
          return text.replace(/春希/g, "你");
        },
      },
      agyCliRunner: async () => ({
        exitCode: 0,
        stdout: "Remaining quota: 7.5%",
        stderr: "",
      }),
    });

    await runtime.start();
    try {
      // 校验 CLI 参数严禁 --effort 与 --dangerously-skip-permissions
      const cliArgs = buildAgyCliArgs({
        prompt: "hi",
        model: "gemini-4-neon-medium",
        printTimeoutSec: 60,
      });
      expect(cliArgs).not.toContain("--effort");
      expect(cliArgs).not.toContain("--dangerously-skip-permissions");

      // 校验 agy usage < 10% 预警
      const usage = await runtime.agyClient.checkAgyUsage();
      expect(usage.remainingPercent).toBe(7.5);
      expect(usage.lowQuotaWarning).toContain("< 10%");

      // 1. 累积 3 轮对话并在第 3 轮道晚安 -> 自动触发伪日记 + 去春希 + 导出 .md
      for (const msg of ["今天去散步了", "路边开了灯", "晚安雪菜"]) {
        nowMs += 60_000;
        await runtime.processRpBatch({
          scope: "owner_private",
          sessionKey: "owner",
          userId: OWNER_QQ,
          messages: [],
          mergedText: msg,
          hasMedia: false,
          isVoice: false,
          startedAtMs: nowMs,
          flushedAtMs: nowMs,
        });
      }

      const diaryPath = path.join(tempDir, "diaries", "2026-12-13.md");
      expect(fs.existsSync(diaryPath)).toBe(true);
      const firstMd = fs.readFileSync(diaryPath, "utf8");
      expect(HARUKI_FORBIDDEN_RE.test(firstMd)).toBe(false);
      expect(firstMd).toContain("雪菜的日记");

      // 2. 晚安后又补聊 4 轮 -> 04:00 兜底触发文末追加【深夜补记】（绝不覆写原文）
      for (let i = 1; i <= 4; i += 1) {
        nowMs += 60_000;
        await runtime.processRpBatch({
          scope: "owner_private",
          sessionKey: "owner",
          userId: OWNER_QQ,
          messages: [],
          mergedText: `睡不着补聊第 ${i} 句`,
          hasMedia: false,
          isVoice: false,
          startedAtMs: nowMs,
          flushedAtMs: nowMs,
        });
      }
      const appendRes = await runtime.diaryService.trigger("scheduled_0400", {
        logicDate: "2026-12-13",
        nowMs: nowMs + 60_000,
      });
      expect(appendRes.action).toBe("appended");
      const secondMd = fs.readFileSync(diaryPath, "utf8");
      expect(secondMd).toContain("## 【深夜补记】");
      expect(secondMd.startsWith(firstMd.trim())).toBe(true);

      // 3. 模拟 agy 连续报错两次 -> DeepSeek 自动降级 + 同类告警 1 小时内仅发 1 次
      failAgy = true;
      const beforeFailSent = transport.sentMessages.length;
      await runtime.processRpBatch({
        scope: "owner_private",
        sessionKey: "owner",
        userId: OWNER_QQ,
        messages: [],
        mergedText: "测试故障降级1",
        hasMedia: false,
        isVoice: false,
        startedAtMs: nowMs,
        flushedAtMs: nowMs,
      });
      await runtime.processRpBatch({
        scope: "owner_private",
        sessionKey: "owner",
        userId: OWNER_QQ,
        messages: [],
        mergedText: "测试故障降级2",
        hasMedia: false,
        isVoice: false,
        startedAtMs: nowMs + 1000,
        flushedAtMs: nowMs + 1000,
      });
      const failSent = transport.sentMessages.slice(beforeFailSent);
      const alerts = failSent.filter((m) => m.text.includes("[系统告警]"));
      expect(alerts).toHaveLength(1); // 1 小时限频生效！
      expect(
        failSent.filter((m) => m.isRp === true && m.text.includes("DeepSeek 顶替")),
      ).toHaveLength(2);

      // 4. 验证 audit_logs 完整落盘
      expect(runtime.stateDb.listAuditLogs(20).length).toBeGreaterThanOrEqual(9);
    } finally {
      await runtime.stop();
    }

    // 5. 验证 standalone 独立免宿主入口可零 DSH 启动并干净停止
    const standaloneRt = await startStandalone(createBaseConfig(makeTempDir("wa2-standalone-")));
    expect(standaloneRt.transport.getStatus().running).toBe(true);
    await standaloneRt.stop();
    expect(standaloneRt.transport.getStatus().running).toBe(false);
  });
});
