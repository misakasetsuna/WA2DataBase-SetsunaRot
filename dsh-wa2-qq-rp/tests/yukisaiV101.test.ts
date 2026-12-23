import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AgyClient, DEFAULT_AGY_MODELS, parseAgyModelsOutput } from "../src/llm/agyClient.js";
import { Wa2BotRuntime } from "../src/runtime.js";
import { LocalMockTransport } from "../src/transport/localMockTransport.js";

const SMOKE_KB_PATH = "../wa2-kb/cache/smoke_pilot.sqlite";
const OWNER_QQ = "100000001";
const AUTH_TOKEN = "v101-test-bearer-token";

const tempDirs: string[] = [];
const envBackup: Record<string, string | undefined> = {};

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function saveAndSetEnv(key: string, value: string | undefined): void {
  if (!(key in envBackup)) {
    envBackup[key] = process.env[key];
  }
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
  for (const key of Object.keys(envBackup)) {
    const prev = envBackup[key];
    if (prev === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = prev;
    }
    delete envBackup[key];
  }
});

describe("Yukisai v1.0.1：动态 agy 模型列表与自定义 OpenAI 兼容 API 热切换", () => {
  it("1. parseAgyModelsOutput 正确解析 agy models 制表符输出、跳过标题行并去重过滤", () => {
    const raw = [
      "Fetching available models...",
      "claude-sonnet-4-6-thinking\tClaude Sonnet 4.6 (Thinking)",
      "gemini-3-1-pro-high\tGemini 3.1 Pro (High)",
      "gemini-3-1-pro-high\tDuplicate Should Be Ignored",
      "gemini-4-neon-medium\tGemini 4 Neon (Medium)",
      "bad model with spaces\tInvalid",
      "",
    ].join("\n");

    const parsed = parseAgyModelsOutput(raw);
    expect(parsed).toEqual([
      { id: "claude-sonnet-4-6-thinking", label: "Claude Sonnet 4.6 (Thinking)" },
      { id: "gemini-3-1-pro-high", label: "Gemini 3.1 Pro (High)" },
      { id: "gemini-4-neon-medium", label: "Gemini 4 Neon (Medium)" },
    ]);
  });

  it("2. AgyClient.listAvailableModels 支持 10 分钟缓存、refresh=true 强刷与 CLI 失败兜底预设", async () => {
    let cliCalls = 0;
    let shouldFail = false;
    const tempDir = makeTempDir("wa2-agy-models-");

    const client = new AgyClient({
      mode: "cli",
      bin: "agy",
      model: "gemini-4-neon-medium",
      emptyCwd: tempDir,
      cliRunner: async () => {
        cliCalls += 1;
        if (shouldFail) {
          throw new Error("cli timeout");
        }
        return {
          stdout: [
            "Fetching available models...",
            `claude-opus-4-6\tClaude Opus 4.6 (call ${cliCalls})`,
            "gemini-4-neon-medium\tGemini 4 Neon (Medium)",
          ].join("\n"),
          stderr: "",
          exitCode: 0,
        };
      },
    });

    const t0 = 1_700_000_000_000;
    const r1 = await client.listAvailableModels(false, t0);
    expect(r1.ok).toBe(true);
    expect(r1.cached).toBe(false);
    expect(r1.fallback).toBe(false);
    expect(r1.models[0].id).toBe("claude-opus-4-6");
    expect(cliCalls).toBe(1);

    // 5 分钟内命中缓存
    const r2 = await client.listAvailableModels(false, t0 + 5 * 60_000);
    expect(r2.cached).toBe(true);
    expect(r2.fallback).toBe(false);
    expect(cliCalls).toBe(1);

    // refresh=true 强制重新拉取
    const r3 = await client.listAvailableModels(true, t0 + 5 * 60_000 + 1000);
    expect(r3.cached).toBe(false);
    expect(r3.models[0].label).toContain("call 2");
    expect(cliCalls).toBe(2);

    // CLI 异常且无缓存时回退内置预设
    const fallbackClient = new AgyClient({
      mode: "cli",
      bin: "agy",
      model: "gemini-4-neon-medium",
      emptyCwd: tempDir,
      cliRunner: async () => {
        throw new Error("spawn ENOENT");
      },
    });
    const rf = await fallbackClient.listAvailableModels(true, t0);
    expect(rf.ok).toBe(true);
    expect(rf.fallback).toBe(true);
    expect(rf.models.length).toBe(DEFAULT_AGY_MODELS.length);
  });

  it("3. GET /api/v1/models/agy、PUT /api/v1/settings 任意安全模型 ID、router/vision 热切换与脱敏/零明文落盘、POST test-custom-api", async () => {
    const tempDir = makeTempDir("wa2-v101-");
    const cfgPath = path.join(tempDir, "config.yaml");
    const envPath = path.join(tempDir, "wa2-bot.env");
    fs.writeFileSync(
      envPath,
      [
        "# existing env file",
        "OTHER_VAR=keep_me",
        "TEST_V101_ROUTER_KEY=sk-oldrouterkey1234",
        "",
      ].join("\n"),
      "utf8",
    );
    saveAndSetEnv("TEST_V101_ROUTER_KEY", "sk-oldrouterkey1234");
    saveAndSetEnv("TEST_V101_VISION_KEY", undefined);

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
  login_password: "V101_SECRET_PASSWORD"
  backup_latest_path: "${path.join(tempDir, "latest.tar.gz").replace(/\\/g, "/")}"
agy:
  mode: "mock"
  model: "gemini-4-neon-medium"
  group_model: "gemini-4-hydrogen-medium"
  diary_model: "gemini-4-neon-medium"
  empty_cwd: "${path.join(tempDir, "agy_empty").replace(/\\/g, "/")}"
router:
  base_url: "https://api.deepseek.com/v1"
  model: "deepseek-chat"
  api_key_env: "TEST_V101_ROUTER_KEY"
  timeout_ms: 12000
vision:
  enabled: true
  base_url: "https://api.siliconflow.cn/v1"
  model: "Qwen/Qwen2.5-VL-72B-Instruct"
  api_key_env: "TEST_V101_VISION_KEY"
  timeout_ms: 15000
stickers:
  dir: "${path.join(tempDir, "stickers").replace(/\\/g, "/")}"
diary:
  dir: "${path.join(tempDir, "diaries").replace(/\\/g, "/")}"
`,
      "utf8",
    );

    const capturedFetchCalls: Array<{ url: string; auth: string | null; model: string }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const reqHeaders = new Headers(init?.headers);
      const parsedBody = init?.body ? (JSON.parse(String(init.body)) as { model?: string }) : {};
      capturedFetchCalls.push({
        url,
        auth: reqHeaders.get("authorization"),
        model: String(parsedBody.model ?? ""),
      });
      return new Response(
        JSON.stringify({
          model: parsedBody.model ?? "mock-model",
          choices: [{ message: { content: "OK" } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const runtime = new Wa2BotRuntime(
      { configPath: cfgPath },
      {
        transport: new LocalMockTransport(),
        deliveryDelayScale: 0,
        envFilePath: envPath,
        customApiFetchImpl: mockFetch,
      },
    );

    await runtime.start();
    const base = `http://127.0.0.1:${runtime.diaryWebServer!.getBoundPort()}`;
    const headers = {
      authorization: `Bearer ${AUTH_TOKEN}`,
      "content-type": "application/json",
    };

    try {
      // 1) 未鉴权访问新接口必须返回 401
      expect((await fetch(`${base}/api/v1/models/agy`)).status).toBe(401);
      expect((await fetch(`${base}/api/v1/actions/test-custom-api`, { method: "POST" })).status).toBe(401);

      // 2) 鉴权访问 GET /api/v1/models/agy
      const modelsRes = await fetch(`${base}/api/v1/models/agy?refresh=1`, { headers });
      expect(modelsRes.status).toBe(200);
      const modelsJson = (await modelsRes.json()) as {
        ok: boolean;
        models: Array<{ id: string; label: string }>;
        fetched_at: string;
      };
      expect(modelsJson.ok).toBe(true);
      expect(modelsJson.models.length).toBeGreaterThanOrEqual(6);
      expect(modelsJson.fetched_at).toBeTruthy();

      // 3) GET /api/v1/settings 返回脱敏状态，绝不回传明文 Key
      const s0Res = await fetch(`${base}/api/v1/settings`, { headers });
      expect(s0Res.status).toBe(200);
      const s0Text = await s0Res.text();
      expect(s0Text).not.toContain("sk-oldrouterkey1234");
      const s0 = JSON.parse(s0Text) as {
        settings: {
          router: { api_key_configured: boolean; api_key_masked: string; base_url: string; model: string };
          vision: { api_key_configured: boolean; api_key_masked: string };
        };
      };
      expect(s0.settings.router.api_key_configured).toBe(true);
      expect(s0.settings.router.api_key_masked).toBe("sk-***1234");
      expect(s0.settings.vision.api_key_configured).toBe(false);
      expect(s0.settings.vision.api_key_masked).toBe("");

      // 4) PUT /api/v1/settings：任意安全 agy 模型 ID + 自定义 router/vision + 单向写入新 Key
      const NEW_ROUTER_KEY = "sk-brandnewrouter9f2a";
      const NEW_VISION_KEY = "sk-visionnewkey7c8d";
      const putRes = await fetch(`${base}/api/v1/settings`, {
        method: "PUT",
        headers,
        body: JSON.stringify({
          agy: {
            model: "claude-sonnet-4-6-thinking",
            diary_model: "gemini-3-1-pro-high",
            group_model: "gpt-oss-120b-medium",
          },
          router: {
            base_url: "https://openrouter.ai/api/v1",
            model: "openai/gpt-4o-mini",
            timeout_ms: 15000,
            api_key: NEW_ROUTER_KEY,
          },
          vision: {
            enabled: true,
            base_url: "https://api.example-vision.com/v1",
            model: "qwen-vl-max",
            timeout_ms: 18000,
            api_key: NEW_VISION_KEY,
          },
        }),
      });
      expect(putRes.status).toBe(200);
      const putText = await putRes.text();
      expect(putText).not.toContain(NEW_ROUTER_KEY);
      expect(putText).not.toContain(NEW_VISION_KEY);
      const putJson = JSON.parse(putText) as {
        settings: {
          agy: { model: string; diary_model: string; group_model: string };
          router: { base_url: string; model: string; api_key_configured: boolean; api_key_masked: string };
          vision: { base_url: string; model: string; api_key_configured: boolean; api_key_masked: string };
        };
      };
      expect(putJson.settings.agy.model).toBe("claude-sonnet-4-6-thinking");
      expect(putJson.settings.agy.diary_model).toBe("gemini-3-1-pro-high");
      expect(putJson.settings.agy.group_model).toBe("gpt-oss-120b-medium");
      expect(putJson.settings.router.base_url).toBe("https://openrouter.ai/api/v1");
      expect(putJson.settings.router.model).toBe("openai/gpt-4o-mini");
      expect(putJson.settings.router.api_key_masked).toBe("sk-***9f2a");
      expect(putJson.settings.vision.base_url).toBe("https://api.example-vision.com/v1");
      expect(putJson.settings.vision.api_key_configured).toBe(true);
      expect(putJson.settings.vision.api_key_masked).toBe("sk-***7c8d");

      // 校验 config.yaml 持久化了非敏感字段，但绝不包含任何明文 API Key
      const yamlAfter = fs.readFileSync(cfgPath, "utf8");
      expect(yamlAfter).toContain("claude-sonnet-4-6-thinking");
      expect(yamlAfter).toContain("https://openrouter.ai/api/v1");
      expect(yamlAfter).toContain("openai/gpt-4o-mini");
      expect(yamlAfter).toContain("https://api.example-vision.com/v1");
      expect(yamlAfter).not.toContain(NEW_ROUTER_KEY);
      expect(yamlAfter).not.toContain(NEW_VISION_KEY);

      // 校验 .env 文件原子更新并保留原有行
      const envAfter = fs.readFileSync(envPath, "utf8");
      expect(envAfter).toContain("OTHER_VAR=keep_me");
      expect(envAfter).toContain(`TEST_V101_ROUTER_KEY=${NEW_ROUTER_KEY}`);
      expect(envAfter).toContain(`TEST_V101_VISION_KEY=${NEW_VISION_KEY}`);
      expect(process.env.TEST_V101_ROUTER_KEY).toBe(NEW_ROUTER_KEY);
      expect(process.env.TEST_V101_VISION_KEY).toBe(NEW_VISION_KEY);

      // 5) 留空 api_key 再次保存其他字段 -> 不覆盖现有 Key
      const putEmptyKeyRes = await fetch(`${base}/api/v1/settings`, {
        method: "PUT",
        headers,
        body: JSON.stringify({
          router: { base_url: "https://openrouter.ai/api/v1", model: "deepseek/deepseek-chat", api_key: "" },
        }),
      });
      expect(putEmptyKeyRes.status).toBe(200);
      expect(process.env.TEST_V101_ROUTER_KEY).toBe(NEW_ROUTER_KEY);

      // 6) POST /api/v1/actions/test-custom-api 连通测试（不传 api_key 自动复用当前环境变量）
      const testRouterRes = await fetch(`${base}/api/v1/actions/test-custom-api`, {
        method: "POST",
        headers,
        body: JSON.stringify({ target: "router" }),
      });
      expect(testRouterRes.status).toBe(200);
      const testRouterText = await testRouterRes.text();
      expect(testRouterText).not.toContain(NEW_ROUTER_KEY);
      const testRouterJson = JSON.parse(testRouterText) as {
        ok: boolean;
        status: number;
        latency_ms: number;
        model_used: string;
        reply_preview: string;
      };
      expect(testRouterJson.ok).toBe(true);
      expect(testRouterJson.status).toBe(200);
      expect(testRouterJson.model_used).toBe("deepseek/deepseek-chat");
      expect(testRouterJson.reply_preview).toBe("OK");
      expect(capturedFetchCalls[0].url).toBe("https://openrouter.ai/api/v1/chat/completions");
      expect(capturedFetchCalls[0].auth).toBe(`Bearer ${NEW_ROUTER_KEY}`);

      // 非法 target 返回 400
      const badTarget = await fetch(`${base}/api/v1/actions/test-custom-api`, {
        method: "POST",
        headers,
        body: JSON.stringify({ target: "unknown" }),
      });
      expect(badTarget.status).toBe(400);
    } finally {
      await runtime.stop();
    }
  });
});
