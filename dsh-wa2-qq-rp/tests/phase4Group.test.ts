import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Wa2BotRuntime } from "../src/runtime.js";
import { LocalMockTransport } from "../src/transport/localMockTransport.js";

const SMOKE_KB_PATH = "../wa2-kb/cache/smoke_pilot.sqlite";
const OWNER_QQ = "100000001";
const BOT_QQ = "399999999";
const GROUP_1 = "100100100";
const GROUP_2 = "200200200";
const UNLISTED_GROUP = "999999999";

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

function makeConfig(tempDir: string, extra?: Record<string, unknown>): Record<string, unknown> {
  return {
    owner_qq: OWNER_QQ,
    phase4_enabled: true,
    allowed_groups: [GROUP_1, GROUP_2],
    group_daily_agy_limit: 50,
    kb_sqlite_path: SMOKE_KB_PATH,
    state_db_path: path.join(tempDir, "wa2_state.sqlite"),
    gateway: {
      debounce_ms: 50,
      max_window_ms: 150,
      qa_ttl_ms: 15 * 60 * 1000,
      group_ring_buffer_size: 45,
    },
    agy: {
      mode: "mock",
      model: "gemini-4-neon-medium",
      group_model: "gemini-4-hydrogen-medium",
      diary_model: "gemini-4-neon-medium",
      empty_cwd: path.join(tempDir, "empty"),
    },
    diary: { dir: path.join(tempDir, "diaries") },
    stickers: { dir: path.join(tempDir, "stickers") },
    ...extra,
  };
}

function makeQuietRouter() {
  return {
    async completeJson() {
      return JSON.stringify({
        need_scene_rag: false,
        search_keywords: [],
        semantic_query: "群聊",
        topic_shifted: false,
        is_goodnight_intent: false,
        nightmare_relevance: 0,
        direct_nightmare_inquiry: false,
        target_emotion: "日常",
        need_web_search: true, // 故意返回 true 验证群聊强屏蔽
        web_query: "不该搜",
        reminder_action: { type: "create", text: "不该建", time_expr: "明天 08:00" },
      });
    },
  };
}

describe("Phase 4 白名单群聊 6 项硬红线验收测试", () => {
  it("1. 显式唤醒与不抢答：普通群聊只进 RingBuffer（0 模型调用），@机器人/引用 RP/前缀唤醒，非白名单群静默丢弃", async () => {
    const tempDir = makeTempDir("wa2-p4-wake-");
    const transport = new LocalMockTransport();
    const agySpy = vi.fn().mockResolvedValue({ ok: true, text: "大家下午好呀！" });
    let nowMs = Date.parse("2026-12-14T08:00:00.000Z");

    const runtime = new Wa2BotRuntime(makeConfig(tempDir), {
      transport,
      now: () => nowMs,
      deliveryDelayScale: 0,
      groupRpCooldownMs: 8_000,
      routerClient: makeQuietRouter(),
      agyMockResponder: agySpy,
    });

    await runtime.start();
    try {
      // 非白名单群 -> 静默丢弃
      await transport.emitText("30001", "#雪菜 你好", { chatType: "group", groupId: UNLISTED_GROUP });
      await new Promise((r) => setTimeout(r, 150));
      expect(agySpy).not.toHaveBeenCalled();

      // 白名单群普通闲聊（未唤醒）-> 仅入 RingBuffer，0 模型调用
      await transport.emitText("30001", "今天午饭吃什么好呢", {
        chatType: "group",
        groupId: GROUP_1,
        nickname: "小明",
      });
      await new Promise((r) => setTimeout(r, 150));
      expect(agySpy).not.toHaveBeenCalled();
      expect(runtime.gateway.groupRingBuffer.getRecent(GROUP_1)).toHaveLength(1);

      // 显式唤醒 1：@机器人
      await transport.emitText("30001", "雪菜午安", {
        chatType: "group",
        groupId: GROUP_1,
        selfId: BOT_QQ,
        isMentionBot: true,
        nickname: "小明",
      });
      await new Promise((r) => setTimeout(r, 150));
      expect(agySpy).toHaveBeenCalledTimes(1);
      const firstBotMsg = transport.sentMessages[0];
      expect(firstBotMsg.replyToMessageId).toBeDefined();

      // 显式唤醒 2：超过 8s 后引用机器人发出的 RP 消息
      nowMs += 9_000;
      await transport.emitText("30002", "我也想听你唱歌", {
        chatType: "group",
        groupId: GROUP_1,
        replyMessageId: firstBotMsg.messageId,
        nickname: "小红",
      });
      await new Promise((r) => setTimeout(r, 150));
      expect(agySpy).toHaveBeenCalledTimes(2);

      // 显式唤醒 3：超过 8s 后使用 /rp 前缀
      nowMs += 9_000;
      await transport.emitText("30003", "/rp 今天天气不错呀", {
        chatType: "group",
        groupId: GROUP_1,
        nickname: "阿强",
      });
      await new Promise((r) => setTimeout(r, 150));
      expect(agySpy).toHaveBeenCalledTimes(3);
    } finally {
      await runtime.stop();
    }
  });

  it("2. Owner 隐私 0 泄露（一票否决）：群聊 Prompt 100% 不含 Owner 私聊事实/事件卡/私聊记录，且不写 Owner 表", async () => {
    const tempDir = makeTempDir("wa2-p4-privacy-");
    const transport = new LocalMockTransport();
    const seenGroupPrompts: string[] = [];

    const runtime = new Wa2BotRuntime(makeConfig(tempDir), {
      transport,
      deliveryDelayScale: 0,
      routerClient: makeQuietRouter(),
      agyMockResponder: async (req) => {
        seenGroupPrompts.push(req.prompt);
        return { ok: true, text: "春希和和纱最近也都挺好的哦！" };
      },
    });

    await runtime.start();
    try {
      // 先在 Owner 私聊写入高敏个人事实、事件卡、私聊记录与日记
      runtime.stateDb.upsertProfileFact({
        category: "隐私",
        fact_text: "OWNER_SECRET_FACT_BANK_PIN_8899",
        weight: 99,
      });
      runtime.stateDb.insertMemoryCard({
        logic_date: "2026-12-14",
        summary: "OWNER_SECRET_CARD_PRIVATE_CONFESSION",
        importance: 99,
      });
      runtime.stateDb.insertRpTurn({
        scope: "owner_private",
        logic_date: "2026-12-14",
        role: "user",
        content: "OWNER_SECRET_PRIVATE_CHAT_LINE",
      });

      // 以 Owner 本人身份在白名单群唤醒雪菜
      await transport.emitText(OWNER_QQ, "#雪菜 大家来聊聊轻音部吧", {
        chatType: "group",
        groupId: GROUP_1,
        nickname: "群主",
      });
      await new Promise((r) => setTimeout(r, 100));

      expect(seenGroupPrompts).toHaveLength(1);
      expect(seenGroupPrompts[0]).not.toContain("OWNER_SECRET_FACT_BANK_PIN_8899");
      expect(seenGroupPrompts[0]).not.toContain("OWNER_SECRET_CARD_PRIVATE_CONFESSION");
      expect(seenGroupPrompts[0]).not.toContain("OWNER_SECRET_PRIVATE_CHAT_LINE");

      // 群聊绝不写入 Owner rp_turns、diaries 或 reminders
      expect(runtime.stateDb.getRecentRpTurns("owner_private", 10)).toHaveLength(1);
      expect(runtime.stateDb.listDiariesByMonth()).toHaveLength(0);
      expect(runtime.stateDb.listReminders()).toHaveLength(0);
    } finally {
      await runtime.stop();
    }
  });

  it("3. 群考据连续追问与并发隔离：RingBuffer 过滤 /wa2 与 [考据]，B 考据与 C 正常 RP 并行不阻塞，--agy 强走 DeepSeek", async () => {
    const tempDir = makeTempDir("wa2-p4-qa-");
    const transport = new LocalMockTransport();
    let nowMs = Date.parse("2026-12-14T09:00:00.000Z");
    let releaseRp!: () => void;
    const qaCalls: string[] = [];
    const agyCalls: string[] = [];

    const runtime = new Wa2BotRuntime(makeConfig(tempDir), {
      transport,
      now: () => nowMs,
      deliveryDelayScale: 0,
      groupQaCooldownMs: 15_000,
      routerClient: makeQuietRouter(),
      fallbackClient: {
        async completeText(prompt) {
          qaCalls.push(prompt);
          return "这是基于原作剧本的客观考据回答。";
        },
      },
      agyMockResponder: async (req) => {
        agyCalls.push(req.prompt);
        await new Promise<void>((r) => {
          releaseRp = r;
        });
        return { ok: true, text: "嗯嗯，群里好热闹呀！" };
      },
    });

    await runtime.start();
    try {
      // 1) 群友 C 先触发耗时群 RP（卡在 agy 生成中）
      await transport.emitText("30003", "#雪菜 来聊聊天", {
        chatType: "group",
        groupId: GROUP_1,
        nickname: "群友C",
      });
      await new Promise((r) => setTimeout(r, 150));
      expect(agyCalls).toHaveLength(1);

      // 2) 趁群 RP 还在生成，群友 A 发 /wa2 --agy（必须忽略 --agy 走 DeepSeek，且立即并发返回不阻塞！）
      await transport.emitText("30001", "/wa2 --agy 成田机场发生在哪一天？", {
        chatType: "group",
        groupId: GROUP_1,
        nickname: "群友A",
      });
      expect(qaCalls).toHaveLength(1);
      expect(agyCalls).toHaveLength(1); // 群友 --agy 0 消耗 agy！

      const qaReply = transport.sentMessages.find((m) => m.text.startsWith("[考据]"));
      expect(qaReply).toBeDefined();

      // RingBuffer 绝不包含 /wa2 提问或 [考据] 回复
      const ring = runtime.gateway.groupRingBuffer.getRecent(GROUP_1);
      expect(ring.every((e) => !e.text.includes("/wa2") && !e.text.includes("[考据]"))).toBe(true);

      // 3) 过 16s 后，群友 A 直接引用机器人 [考据] 消息连续追问（自动带入 qa_turns）
      nowMs += 16_000;
      await transport.emitText("30001", "那后一场发生了什么？", {
        chatType: "group",
        groupId: GROUP_1,
        replyMessageId: qaReply!.messageId,
        nickname: "群友A",
      });
      expect(qaCalls).toHaveLength(2);
      expect(qaCalls[1]).toContain("考据会话上文");
      expect(runtime.stateDb.getQaTurns(`${GROUP_1}:30001`).length).toBeGreaterThanOrEqual(4);

      // 放行群友 C 的 RP
      releaseRp();
      await new Promise((r) => setTimeout(r, 60));
    } finally {
      await runtime.stop();
    }
  });

  it("4. 双层群记忆防跨群串台：同一 user_id 在群 1 与群 2 的 group_member_memory 完全独立", async () => {
    const tempDir = makeTempDir("wa2-p4-mem-");
    const transport = new LocalMockTransport();
    const runtime = new Wa2BotRuntime(makeConfig(tempDir), {
      transport,
      deliveryDelayScale: 0,
      routerClient: makeQuietRouter(),
      agyMockResponder: async () => ({ ok: true, text: "收到啦！" }),
    });

    await runtime.start();
    try {
      await transport.emitText("55555", "#雪菜 我在群一最喜欢吉他", {
        chatType: "group",
        groupId: GROUP_1,
        nickname: "吉他手",
      });
      await transport.emitText("55555", "#雪菜 我在群二只聊摄影", {
        chatType: "group",
        groupId: GROUP_2,
        nickname: "摄影师",
      });
      await new Promise((r) => setTimeout(r, 120));

      const m1 = runtime.stateDb.getGroupMemberMemory(GROUP_1, "55555");
      const m2 = runtime.stateDb.getGroupMemberMemory(GROUP_2, "55555");
      expect(m1?.profile_text).toContain("吉他");
      expect(m1?.profile_text).not.toContain("摄影");
      expect(m2?.profile_text).toContain("摄影");
      expect(m2?.profile_text).not.toContain("吉他");
    } finally {
      await runtime.stop();
    }
  });

  it("5. 冷却与每日 agy 熔断：单群 8s 冷却、单人 /wa2 15s 冷却、达每日 agy 上限自动降级 DeepSeek", async () => {
    const tempDir = makeTempDir("wa2-p4-cool-");
    const transport = new LocalMockTransport();
    let nowMs = Date.parse("2026-12-14T10:00:00.000Z");
    const agySpy = vi.fn().mockResolvedValue({ ok: true, text: "agy 群回复" });
    const deepseekSpy = vi.fn().mockResolvedValue("DeepSeek 限额顶替回复");

    const runtime = new Wa2BotRuntime(
      makeConfig(tempDir, { group_daily_agy_limit: 1 }), // 每日上限设为 1 便于验证熔断
      {
        transport,
        now: () => nowMs,
        deliveryDelayScale: 0,
        groupRpCooldownMs: 8_000,
        groupQaCooldownMs: 15_000,
        routerClient: makeQuietRouter(),
        agyMockResponder: agySpy,
        fallbackClient: { completeText: deepseekSpy },
      },
    );

    await runtime.start();
    try {
      // 第 1 次群 RP -> 消耗 agy（1/1）
      await transport.emitText("40001", "#雪菜 第一句", { chatType: "group", groupId: GROUP_1 });
      await new Promise((r) => setTimeout(r, 150));
      expect(agySpy).toHaveBeenCalledTimes(1);

      // 3 秒内（<8s 冷却）再唤醒 -> 冷却静默拦截，不调模型
      nowMs += 3_000;
      await transport.emitText("40002", "#雪菜 刷屏第二句", { chatType: "group", groupId: GROUP_1 });
      await new Promise((r) => setTimeout(r, 150));
      expect(agySpy).toHaveBeenCalledTimes(1);
      expect(deepseekSpy).toHaveBeenCalledTimes(0);

      // 超过 8s 后再唤醒 -> 已达 group_daily_agy_limit=1，自动无缝降级 DeepSeek！
      nowMs += 9_000;
      await transport.emitText("40002", "#雪菜 达上限后的提问", { chatType: "group", groupId: GROUP_1 });
      await new Promise((r) => setTimeout(r, 150));
      expect(agySpy).toHaveBeenCalledTimes(1);
      expect(deepseekSpy).toHaveBeenCalledTimes(1);

      // 单人 /wa2 15s 冷却验证
      const beforeQa = deepseekSpy.mock.calls.length;
      await transport.emitText("40001", "/wa2 问题一", { chatType: "group", groupId: GROUP_1 });
      nowMs += 5_000; // < 15s 冷却
      await transport.emitText("40001", "/wa2 刷屏问题二", { chatType: "group", groupId: GROUP_1 });
      expect(deepseekSpy.mock.calls.length - beforeQa).toBe(1);
    } finally {
      await runtime.stop();
    }
  });

  it("6. Tab 2 热更新联动：PUT /api/v1/settings 开启 phase4 并写入新群号，无需重启立即生效", async () => {
    const tempDir = makeTempDir("wa2-p4-hot-");
    const cfgPath = path.join(tempDir, "config.yaml");
    fs.writeFileSync(
      cfgPath,
      `owner_qq: "${OWNER_QQ}"
phase4_enabled: false
allowed_groups: []
kb_sqlite_path: "${SMOKE_KB_PATH}"
state_db_path: "${path.join(tempDir, "wa2_state.sqlite").replace(/\\/g, "/")}"
transport:
  mode: "local_mock"
web:
  enabled: true
  host: "127.0.0.1"
  port: 0
  auth_token: "hot-token"
  login_password: "hot-password"
  backup_latest_path: "${path.join(tempDir, "bak.tar.gz").replace(/\\/g, "/")}"
gateway:
  debounce_ms: 50
  max_window_ms: 150
agy:
  mode: "mock"
  empty_cwd: "${path.join(tempDir, "empty").replace(/\\/g, "/")}"
`,
      "utf8",
    );

    const transport = new LocalMockTransport();
    const agySpy = vi.fn().mockResolvedValue({ ok: true, text: "新群大家好！" });
    const runtime = new Wa2BotRuntime(
      { configPath: cfgPath },
      {
        transport,
        deliveryDelayScale: 0,
        routerClient: makeQuietRouter(),
        agyMockResponder: agySpy,
      },
    );

    await runtime.start();
    const base = `http://127.0.0.1:${runtime.diaryWebServer!.getBoundPort()}`;

    try {
      // 开启前新群静默丢弃
      await transport.emitText("60001", "#雪菜 测试", { chatType: "group", groupId: "88886666" });
      await new Promise((r) => setTimeout(r, 150));
      expect(agySpy).not.toHaveBeenCalled();

      // 通过 Tab 2 API 热更新开启 phase4 并写入新群号 88886666
      const res = await fetch(`${base}/api/v1/settings`, {
        method: "PUT",
        headers: {
          authorization: "Bearer hot-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          phase4: { enabled: true, whitelist_groups: ["88886666"], group_daily_agy_limit: 30 },
        }),
      });
      expect(res.status).toBe(200);

      // 无需重启，新群立即响应唤醒！
      await transport.emitText("60001", "#雪菜 热更新成功啦", { chatType: "group", groupId: "88886666" });
      await new Promise((r) => setTimeout(r, 150));
      expect(agySpy).toHaveBeenCalledTimes(1);
    } finally {
      await runtime.stop();
    }
  });
});
