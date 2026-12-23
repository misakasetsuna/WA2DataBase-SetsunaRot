import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { StateDb } from "../src/db/stateDb.js";
import { OpenAiCompatVisionClient } from "../src/gateway/mediaProcessor.js";
import { Wa2BotRuntime } from "../src/runtime.js";
import { LocalMockTransport } from "../src/transport/localMockTransport.js";

const SMOKE_KB_PATH = "../wa2-kb/cache/smoke_pilot.sqlite";
const OWNER_QQ = "100000001";
const AUTH_TOKEN = "v103-prompt-inspector-token";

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

describe("Yukisai v1.0.3：全链路「提示词透视（Prompt Inspector）」", () => {
  it("1. llm_prompt_traces 自动滚动限容 150 条、支持按通道筛选与分页、单条全文查询", () => {
    const db = new StateDb(":memory:");
    try {
      for (let i = 1; i <= 165; i += 1) {
        const channel = i % 3 === 0 ? "vision" : i % 2 === 0 ? "router" : "primary";
        db.insertPromptTrace(
          {
            channel,
            task_type: channel === "vision" ? "vision_caption" : channel === "router" ? "router_intent" : "private_rp_full",
            scope: "owner_private",
            model: "test-model",
            system_prompt: `SYS_${i}`,
            user_prompt: `USER_PROMPT_${i} `.repeat(20),
            response_text: `REPLY_${i}`,
            duration_ms: 100 + i,
            ok: true,
          },
          150,
        );
      }

      // 最旧的 15 条已被自动清理
      expect(db.getPromptTraceById(1)).toBeUndefined();
      expect(db.getPromptTraceById(15)).toBeUndefined();
      const oldestKept = db.getPromptTraceById(16);
      expect(oldestKept).toBeDefined();
      expect(oldestKept?.system_prompt).toBe("SYS_16");

      const page1 = db.listPromptTraces({ channel: "all", limit: 40 });
      expect(page1.items).toHaveLength(40);
      expect(page1.has_more).toBe(true);
      expect(page1.items[0].trace_id).toBe(165);
      expect(page1.items[0].prompt_preview.length).toBeLessThanOrEqual(181);

      const page2 = db.listPromptTraces({
        channel: "all",
        limit: 40,
        beforeId: page1.items[page1.items.length - 1].trace_id,
      });
      expect(page2.items[0].trace_id).toBe(125);

      const visionOnly = db.listPromptTraces({ channel: "vision", limit: 100 });
      expect(visionOnly.items.length).toBeGreaterThan(0);
      expect(visionOnly.items.every((x) => x.channel === "vision")).toBe(true);
    } finally {
      db.close();
    }
  });

  it("2. Vision 识图埋点严禁记录原始 Base64 字节，仅记录文本 Prompt 与图片元信息", async () => {
    const captured: Array<{ user_prompt?: string; response_text?: string; channel: string }> = [];
    const pngBytes = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(3072, 0x41),
    ]);
    const b64Marker = pngBytes.toString("base64").slice(0, 32);

    const visionClient = new OpenAiCompatVisionClient({
      baseUrl: "https://vision.example.test/v1",
      apiKey: "sk-vision-secret-never-log-9999",
      model: "qwen-vl-test",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: "一张在雪地里拍摄的咖啡杯照片" } }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      onPromptTrace: (t) => captured.push(t),
    });

    const caption = await visionClient.describeImage({ md5: "abc123", data: pngBytes });
    expect(caption).toBe("一张在雪地里拍摄的咖啡杯照片");
    expect(captured).toHaveLength(1);
    expect(captured[0].channel).toBe("vision");
    expect(captured[0].user_prompt).toContain("[附带图片: image/png, 3 KB]");
    expect(captured[0].user_prompt).not.toContain(b64Marker);
    expect(captured[0].user_prompt).not.toContain("data:image/");
    expect(captured[0].user_prompt).not.toContain("sk-vision-secret-never-log-9999");
  });

  it("3. 3 个强鉴权 HTTP 接口（未鉴权 401）、静态模板 8 项总览、实时聊天自动写入主大脑追踪记录", async () => {
    const tempDir = makeTempDir("wa2-v103-");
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
  auth_token: "${AUTH_TOKEN}"
  login_password: "V103_PASSWORD"
  backup_latest_path: "${path.join(tempDir, "latest.tar.gz").replace(/\\/g, "/")}"
agy:
  mode: "mock"
  model: "gemini-4-neon-medium"
  group_model: "gemini-4-hydrogen-medium"
  diary_model: "gemini-4-neon-medium"
  empty_cwd: "${path.join(tempDir, "agy_empty").replace(/\\/g, "/")}"
persona:
  custom_nickname: "阿雪"
  private_extra_prompt: "冬天记得提醒多穿衣服"
stickers:
  dir: "${path.join(tempDir, "stickers").replace(/\\/g, "/")}"
diary:
  dir: "${path.join(tempDir, "diaries").replace(/\\/g, "/")}"
`,
      "utf8",
    );

    const runtime = new Wa2BotRuntime(
      { configPath: cfgPath },
      {
        transport: new LocalMockTransport(),
        deliveryDelayScale: 0,
        nightmareRng: () => 0.99,
        agyMockResponder: async () => ({ ok: true, text: "雪菜看到你的消息啦。" }),
      },
    );

    await runtime.start();
    const base = `http://127.0.0.1:${runtime.diaryWebServer!.getBoundPort()}`;
    const headers = {
      authorization: `Bearer ${AUTH_TOKEN}`,
      "content-type": "application/json",
    };

    try {
      // 1) 三个新接口未鉴权均返回 401
      expect((await fetch(`${base}/api/v1/prompts/traces`)).status).toBe(401);
      expect((await fetch(`${base}/api/v1/prompts/traces/1`)).status).toBe(401);
      expect((await fetch(`${base}/api/v1/prompts/templates`)).status).toBe(401);

      // 2) 触发一次真实私聊生成 -> 自动写入 primary 通道 trace
      const chatRes = await runtime.handleDirectOwnerChat({ text: "今天下雪了好冷呀" });
      expect(chatRes.replies.length).toBeGreaterThan(0);

      // 3) GET /api/v1/prompts/traces
      const tracesRes = await fetch(`${base}/api/v1/prompts/traces?channel=primary&limit=20`, { headers });
      expect(tracesRes.status).toBe(200);
      const tracesText = await tracesRes.text();
      expect(tracesText).not.toContain(AUTH_TOKEN);
      expect(tracesText).not.toContain("V103_PASSWORD");
      const tracesJson = JSON.parse(tracesText) as {
        ok: boolean;
        items: Array<{ trace_id: number; channel: string; task_type: string; user_chars: number; prompt_preview: string }>;
        has_more: boolean;
      };
      expect(tracesJson.ok).toBe(true);
      expect(tracesJson.items.length).toBeGreaterThanOrEqual(1);
      const latest = tracesJson.items[0];
      expect(latest.channel).toBe("primary");
      expect(latest.task_type).toBe("private_rp_full");
      expect(latest.user_chars).toBeGreaterThan(50);

      // 4) GET /api/v1/prompts/traces/:trace_id 与 404
      const detailRes = await fetch(`${base}/api/v1/prompts/traces/${latest.trace_id}`, { headers });
      expect(detailRes.status).toBe(200);
      const detailJson = (await detailRes.json()) as {
        ok: boolean;
        trace: { user_prompt: string; response_text: string };
      };
      expect(detailJson.ok).toBe(true);
      expect(detailJson.trace.user_prompt).toContain("今天下雪了好冷呀");
      expect(detailJson.trace.response_text).toContain("雪菜看到你的消息啦");

      expect((await fetch(`${base}/api/v1/prompts/traces/999999`, { headers })).status).toBe(404);

      // 5) GET /api/v1/prompts/templates 返回 8 组真实模板并附带当前生效微调
      const tplRes = await fetch(`${base}/api/v1/prompts/templates`, { headers });
      expect(tplRes.status).toBe(200);
      const tplJson = (await tplRes.json()) as {
        ok: boolean;
        items: Array<{ id: string; channel: string; title: string; content: string }>;
      };
      expect(tplJson.ok).toBe(true);
      expect(tplJson.items).toHaveLength(8);
      const ownerPersona = tplJson.items.find((x) => x.id === "owner_private_persona");
      expect(ownerPersona?.content).toContain("阿雪");
      expect(ownerPersona?.content).toContain("冬天记得提醒多穿衣服");
    } finally {
      await runtime.stop();
    }
  });
});
