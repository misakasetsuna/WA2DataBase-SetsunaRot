import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseAgyUsageQuotas } from "../src/llm/agyClient.js";
import { Wa2BotRuntime } from "../src/runtime.js";
import { LocalMockTransport } from "../src/transport/localMockTransport.js";

const SMOKE_KB_PATH = "../wa2-kb/cache/smoke_pilot.sqlite";
const OWNER_QQ = "100000001";
const AUTH_TOKEN = "console-secret-bearer-token";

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

describe("Step 4D：4-Tab「雪菜总控制台」与长周期连续会话验收", () => {
  it("1. 安全设置热更新（绝不泄露/篡改密钥）、表情包防穿越上传删改、提醒/记忆/审计/手动动作全链路", async () => {
    const tempDir = makeTempDir("wa2-console-");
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
  onebot_ws:
    bearer_token: "TOP_SECRET_ONEBOT_TOKEN"
web:
  enabled: true
  host: "127.0.0.1"
  port: 0
  auth_token: "${AUTH_TOKEN}"
  login_password: "TOP_SECRET_PASSWORD"
  backup_latest_path: "${path.join(tempDir, "latest.tar.gz").replace(/\\/g, "/")}"
agy:
  mode: "mock"
  model: "gemini-4-neon-medium"
  group_model: "gemini-4-hydrogen-medium"
  diary_model: "gemini-4-neon-medium"
  empty_cwd: "${path.join(tempDir, "agy_empty").replace(/\\/g, "/")}"
  session_reuse_enabled: true
  max_reuse_gap_minutes: 360
  max_reuse_turns: 25
stickers:
  dir: "${path.join(tempDir, "stickers").replace(/\\/g, "/")}"
diary:
  dir: "${path.join(tempDir, "diaries").replace(/\\/g, "/")}"
`,
      "utf8",
    );

    const transport = new LocalMockTransport();
    const runtime = new Wa2BotRuntime(
      { configPath: cfgPath },
      {
        transport,
        deliveryDelayScale: 0,
        nightmareRng: () => 0.99,
        agyMockResponder: async () => ({ ok: true, text: "雪菜收到啦，今天也很开心。" }),
      },
    );

    await runtime.start();
    const base = `http://127.0.0.1:${runtime.diaryWebServer!.getBoundPort()}`;
    const headers = {
      authorization: `Bearer ${AUTH_TOKEN}`,
      "content-type": "application/json",
    };

    try {
      // 0) 首页包含 4-Tab 总控制台标题
      const html = await (await fetch(`${base}/`)).text();
      expect(html).toContain("雪菜总控制台");
      expect(html).toContain("2. 运行设置");
      expect(html).toContain("3. 表情/提醒/记忆");
      expect(html).toContain("4. 状态与审计");

      // 1) GET /api/v1/settings 绝不包含任何密钥
      const getSetRes = await fetch(`${base}/api/v1/settings`, { headers });
      expect(getSetRes.status).toBe(200);
      const getSetText = await getSetRes.text();
      expect(getSetText).not.toContain("TOP_SECRET_ONEBOT_TOKEN");
      expect(getSetText).not.toContain("TOP_SECRET_PASSWORD");
      expect(getSetText).not.toContain(AUTH_TOKEN);

      // 2) PUT /api/v1/settings 热生效 + 拦截非法敏感字段，原密钥 100% 完好
      const putSetRes = await fetch(`${base}/api/v1/settings`, {
        method: "PUT",
        headers,
        body: JSON.stringify({
          agy: { model: "gemini-4-neon-low", max_reuse_gap_minutes: 240, max_reuse_turns: 20 },
          debounce: { window_ms: 3500, max_wait_ms: 10000 },
          nightmare: { prob_rel0: 0.08, prob_rel1: 0.2, prob_rel2: 0.7 },
          phase4: { enabled: true, whitelist_groups: ["12345678"], group_daily_agy_limit: 80 },
          // 非法尝试篡改敏感字段
          llm: { api_key: "HACKED_KEY" },
          onebot: { bearer_token: "HACKED_TOKEN" },
          owner_qq: "99999999",
        }),
      });
      expect(putSetRes.status).toBe(200);
      const putJson = (await putSetRes.json()) as {
        settings: { agy: { model: string; max_reuse_turns: number }; phase4: { enabled: boolean } };
        ignoredKeys: string[];
      };
      expect(putJson.settings.agy.model).toBe("gemini-4-neon-low");
      expect(putJson.settings.agy.max_reuse_turns).toBe(20);
      expect(putJson.settings.phase4.enabled).toBe(true);
      expect(putJson.ignoredKeys).toEqual(expect.arrayContaining(["llm", "onebot", "owner_qq"]));

      // 校验磁盘 config.yaml 原密钥与 owner_qq 完好无损
      const savedYaml = fs.readFileSync(cfgPath, "utf8");
      expect(savedYaml).toContain("TOP_SECRET_ONEBOT_TOKEN");
      expect(savedYaml).toContain("TOP_SECRET_PASSWORD");
      expect(savedYaml).toContain(OWNER_QQ);
      expect(savedYaml).not.toContain("HACKED_KEY");
      expect(savedYaml).not.toContain("HACKED_TOKEN");

      // 3) 表情包上传（拦截 ../ 路径穿越与非图片后缀）、预览、列表与删除
      const fakePngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64");
      const badPath = await fetch(`${base}/api/v1/stickers`, {
        method: "POST",
        headers,
        body: JSON.stringify({ filename: "../escape.png", content_base64: fakePngB64 }),
      });
      expect(badPath.status).toBe(400);

      const badExt = await fetch(`${base}/api/v1/stickers`, {
        method: "POST",
        headers,
        body: JSON.stringify({ filename: "malware.sh", content_base64: fakePngB64 }),
      });
      expect(badExt.status).toBe(400);

      const upOk = await fetch(`${base}/api/v1/stickers`, {
        method: "POST",
        headers,
        body: JSON.stringify({ filename: "setsuna_开心_微笑.png", content_base64: fakePngB64 }),
      });
      expect(upOk.status).toBe(201);

      const stList = (await (await fetch(`${base}/api/v1/stickers`, { headers })).json()) as {
        items: Array<{ filename: string; previewUrl: string }>;
      };
      expect(stList.items).toHaveLength(1);
      expect(stList.items[0].filename).toBe("setsuna_开心_微笑.png");

      const prevRes = await fetch(`${base}${stList.items[0].previewUrl}`, { headers });
      expect(prevRes.status).toBe(200);
      expect(prevRes.headers.get("content-type")).toBe("image/png");

      const delSt = await fetch(`${base}/api/v1/stickers/${encodeURIComponent("setsuna_开心_微笑.png")}`, {
        method: "DELETE",
        headers,
      });
      expect(delSt.status).toBe(200);

      // 4) 提醒增删
      const addRm = await fetch(`${base}/api/v1/reminders`, {
        method: "POST",
        headers,
        body: JSON.stringify({ content: "喝温水", time_expr: "30分钟后" }),
      });
      expect(addRm.status).toBe(201);
      const rmId = ((await addRm.json()) as { reminder_id: number }).reminder_id;
      const rmList = (await (await fetch(`${base}/api/v1/reminders`, { headers })).json()) as {
        items: Array<{ reminder_id: number }>;
      };
      expect(rmList.items.some((r) => r.reminder_id === rmId)).toBe(true);
      const delRm = await fetch(`${base}/api/v1/reminders/${rmId}`, { method: "DELETE", headers });
      expect(delRm.status).toBe(200);

      // 5) 记忆事实改删 & 事件卡删除
      const factId = runtime.stateDb.upsertProfileFact({ category: "偏好", fact_text: "喜欢拿铁", weight: 70 });
      const cardId = runtime.stateDb.insertMemoryCard({ logic_date: "2026-12-14", summary: "测试事件卡" });
      const putFact = await fetch(`${base}/api/v1/memory/facts/${factId}`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ fact_text: "喜欢热拿铁加肉桂" }),
      });
      expect(putFact.status).toBe(200);
      const memData = (await (await fetch(`${base}/api/v1/memory`, { headers })).json()) as {
        facts: Array<{ fact_id: number; fact_text: string }>;
        cards: Array<{ card_id: number }>;
      };
      expect(memData.facts.find((f) => f.fact_id === factId)?.fact_text).toBe("喜欢热拿铁加肉桂");
      expect((await fetch(`${base}/api/v1/memory/facts/${factId}`, { method: "DELETE", headers })).status).toBe(200);
      expect((await fetch(`${base}/api/v1/memory/cards/${cardId}`, { method: "DELETE", headers })).status).toBe(200);

      // 6) 审计日志与手动动作（agy-usage / reset-session）
      runtime.stateDb.insertAuditLog({ scope: "owner_private", payload: { test: true } });
      const auditData = (await (await fetch(`${base}/api/v1/audit?limit=20`, { headers })).json()) as {
        items: Array<{ payload: { test?: boolean } }>;
      };
      expect(auditData.items.length).toBeGreaterThanOrEqual(1);

      const usageRes = await fetch(`${base}/api/v1/actions/agy-usage`, { method: "POST", headers });
      expect(usageRes.status).toBe(200);

      const resetRes = await fetch(`${base}/api/v1/actions/reset-session`, { method: "POST", headers });
      expect(resetRes.status).toBe(200);
      expect(((await resetRes.json()) as { sessionReset: boolean }).sessionReset).toBe(true);
    } finally {
      await runtime.stop();
    }
  });

  it("2. 长周期连续会话：6 小时内不断续、25 轮满轮自动压缩换档、伪日记写完后自动重置会话", async () => {
    const tempDir = makeTempDir("wa2-long-sess-");
    const transport = new LocalMockTransport();
    let nowMs = Date.parse("2026-12-14T02:00:00.000Z"); // 北京时间 10:00
    const resumeFlags: boolean[] = [];

    const runtime = new Wa2BotRuntime(
      {
        owner_qq: OWNER_QQ,
        kb_sqlite_path: SMOKE_KB_PATH,
        state_db_path: path.join(tempDir, "wa2_state.sqlite"),
        diary: { dir: path.join(tempDir, "diaries"), min_turns: 3, append_min_turns: 4 },
        agy: {
          mode: "mock",
          model: "gemini-4-neon-medium",
          group_model: "gemini-4-hydrogen-medium",
          diary_model: "gemini-4-neon-medium",
          empty_cwd: path.join(tempDir, "empty"),
          session_reuse_enabled: true,
          max_reuse_gap_minutes: 360,
          max_reuse_turns: 25,
        },
      },
      {
        transport,
        now: () => nowMs,
        deliveryDelayScale: 0,
        nightmareRng: () => 0.99,
        routerClient: {
          async completeJson() {
            return JSON.stringify({
              need_scene_rag: false,
              search_keywords: [],
              semantic_query: "日常",
              topic_shifted: true, // 普通小切话题不再强切 agy 会话
              is_goodnight_intent: false,
              nightmare_relevance: 0,
              direct_nightmare_inquiry: false,
              target_emotion: "日常",
              need_web_search: false,
              web_query: "",
              reminder_action: { type: "none" },
            });
          },
        },
        agyMockResponder: async (req) => {
          resumeFlags.push(req.usedResume);
          return {
            ok: true,
            text: "嗯嗯，一直都在陪你聊呢。",
            sessionId: req.sessionId ?? `long_sess_${nowMs}`,
          };
        },
      },
    );

    await runtime.start();
    try {
      // 第 1 轮新开
      await runtime.processRpBatch({
        scope: "owner_private",
        sessionKey: "owner",
        userId: OWNER_QQ,
        messages: [],
        mergedText: "早安雪菜",
        hasMedia: false,
        isVoice: false,
        startedAtMs: nowMs,
        flushedAtMs: nowMs,
      });
      expect(resumeFlags[0]).toBe(false);

      // 间隔 5 小时（<= 360 分钟）-> 仍无缝复用同一会话！
      nowMs += 5 * 60 * 60 * 1000;
      await runtime.processRpBatch({
        scope: "owner_private",
        sessionKey: "owner",
        userId: OWNER_QQ,
        messages: [],
        mergedText: "下午好呀",
        hasMedia: false,
        isVoice: false,
        startedAtMs: nowMs,
        flushedAtMs: nowMs,
      });
      expect(resumeFlags[1]).toBe(true);

      // 继续聊满 25 轮 -> 第 26 轮触发满轮自动压缩换档（resumeFlags[25] === false）
      for (let t = 3; t <= 26; t += 1) {
        nowMs += 2 * 60 * 1000;
        await runtime.processRpBatch({
          scope: "owner_private",
          sessionKey: "owner",
          userId: OWNER_QQ,
          messages: [],
          mergedText: `第 ${t} 轮日常`,
          hasMedia: false,
          isVoice: false,
          startedAtMs: nowMs,
          flushedAtMs: nowMs,
        });
      }
      expect(resumeFlags[24]).toBe(true);  // 第 25 轮仍在复用
      expect(resumeFlags[25]).toBe(false); // 第 26 轮满 25 轮自动压卡并换档新会话
      expect(runtime.stateDb.getRecentMemoryCards(10).length).toBeGreaterThan(0);

      // 写完伪日记后，自动重置 active_agy_session_id
      expect(runtime.agyClient.getSessionState().sessionId).not.toBeNull();
      const diaryRes = await runtime.diaryService.trigger("manual", { nowMs: nowMs + 60_000 });
      expect(diaryRes.action).toBe("created");
      expect(runtime.agyClient.getSessionState().sessionId).toBeNull();
    } finally {
      await runtime.stop();
    }
  });

  it("3. Step 4E：6 大分组 30+ 项热调设置边界校验/密钥拦截 + parseAgyUsageQuotas 真实制表符解析", async () => {
    // 1) 真实 agy usage 制表符输出解析
    const rawUsage = [
      "Gemini Models\tWeekly Limit Remaining\t85%\t2026-12-20T09:09:19Z",
      "Gemini Models\tFive Hour Limit Remaining\t50%\t2026-12-14T12:13:20Z",
      "Claude and GPT models\tWeekly Limit Remaining\t100%\t",
      "Claude and GPT models\tFive Hour Limit Remaining\t100%\t",
    ].join("\n");
    const nowMs = Date.parse("2026-12-14T09:01:20Z");
    const quotas = parseAgyUsageQuotas(rawUsage, nowMs);
    expect(quotas).toHaveLength(4);
    expect(quotas[0].modelGroup).toBe("Gemini Models");
    expect(quotas[0].remainingPercent).toBe(85);
    expect(quotas[1].remainingPercent).toBe(50);
    expect(quotas[1].resetAtBeijing).toBe("12-14 20:13 北京时间");
    expect(quotas[1].resetCountdown).toContain("3 小时 12 分钟后重置");
    expect(quotas[2].resetAtBeijing).toBeNull();

    // 2) 全量 6 大分组白名单热更新、越界钳位与非法密钥字段硬拦截
    const tempDir = makeTempDir("wa2-step4e-");
    const cfgPath = path.join(tempDir, "config.yaml");
    fs.writeFileSync(
      cfgPath,
      `owner_qq: "${OWNER_QQ}"
kb_sqlite_path: "${SMOKE_KB_PATH}"
state_db_path: "${path.join(tempDir, "wa2_state.sqlite").replace(/\\/g, "/")}"
transport:
  mode: "local_mock"
  onebot_ws:
    bearer_token: "KEEP_ME_ONEBOT"
web:
  enabled: true
  host: "127.0.0.1"
  port: 0
  auth_token: "${AUTH_TOKEN}"
  login_password: "KEEP_ME_LOGIN_PWD"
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
      const putRes = await fetch(`${base}/api/v1/settings`, {
        method: "PUT",
        headers: {
          authorization: `Bearer ${AUTH_TOKEN}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          agy: { print_timeout_sec: 999, low_quota_alert_percent: 15, max_reuse_gap_minutes: 99999, max_reuse_turns: 40 },
          vision: { enabled: false, api_key_env: "HACKED_VISION_ENV" },
          alerts: { edge_offline_minutes: 12 },
          postcheck: { forbid_haruki_in_private: false },
          persona: { custom_nickname: "阿明", private_extra_prompt: "多关心天气", group_extra_prompt: "轻松活泼" },
          owner_tools: { web_search_enabled: false, reminders_enabled: false },
          delivery: { split_enabled: false, delay_scale: 0.5, qq_face_enabled: false },
          stickers: { enabled: false, probability: 0.35 },
          prompt: { max_tokens: 9500, recent_window_turns: 16 },
          sticky: { default_turns: 7 },
          retrieval: { lorebook_budget_tokens: 600, scene_top_k: 3, vector_enabled: false },
          diary: { auto_goodnight_enabled: false, fallback_hour_cst: 5, min_turns_to_write: 5, min_turns_to_append: 6 },
          phase4: {
            enabled: true,
            whitelist_groups: ["123456"],
            group_daily_agy_limit: 120,
            wake_prefixes: ["/rp ", "!雪菜 "],
            group_qa_enabled: false,
            group_stickers_enabled: false,
            group_nightmare_enabled: false,
            group_rp_cooldown_sec: 12,
            group_qa_cooldown_sec: 20,
            group_context_messages: 30,
          },
          web: { auth_token: "HACKED", login_password: "HACKED" },
        }),
      });
      expect(putRes.status).toBe(200);
      const data = (await putRes.json()) as {
        settings: Record<string, Record<string, unknown>>;
        ignoredKeys: string[];
      };
      // 边界钳位生效
      expect(data.settings.agy.print_timeout_sec).toBe(120);
      expect(data.settings.agy.max_reuse_gap_minutes).toBe(10080);
      expect(data.settings.vision.enabled).toBe(false);
      expect(data.settings.persona.custom_nickname).toBe("阿明");
      expect(data.settings.delivery.split_enabled).toBe(false);
      expect(data.settings.prompt.max_tokens).toBe(9500);
      expect(data.settings.diary.fallback_hour_cst).toBe(5);
      expect(data.settings.phase4.group_rp_cooldown_sec).toBe(12);
      // 敏感字段被硬拦截
      expect(data.ignoredKeys).toEqual(expect.arrayContaining(["vision.api_key_env", "web"]));

      const saved = fs.readFileSync(cfgPath, "utf8");
      expect(saved).toContain("KEEP_ME_ONEBOT");
      expect(saved).toContain("KEEP_ME_LOGIN_PWD");
      expect(saved).not.toContain("HACKED_VISION_ENV");
      expect(saved).not.toContain("HACKED");
    } finally {
      await runtime.stop();
    }
  });
});
