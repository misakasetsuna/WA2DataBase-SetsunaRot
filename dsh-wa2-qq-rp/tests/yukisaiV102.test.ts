import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Wa2BotRuntime } from "../src/runtime.js";
import { LocalMockTransport } from "../src/transport/localMockTransport.js";

const SMOKE_KB_PATH = "../wa2-kb/cache/smoke_pilot.sqlite";
const OWNER_QQ = "100000001";
const AUTH_TOKEN = "v102-test-bearer-token";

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

describe("Yukisai v1.0.2：主大脑多引擎抽象（agy_cli / openai_compat）与无绑定热切换", () => {
  it("1. 支持热切 provider=openai_compat 生成、只写不读 api_key、/api/v1/models/primary 双引擎拉取与 test-custom-api(primary)", async () => {
    const tempDir = makeTempDir("wa2-v102-");
    const cfgPath = path.join(tempDir, "config.yaml");
    const envPath = path.join(tempDir, "wa2-bot.env");
    fs.writeFileSync(envPath, "KEEP_LINE=1\n", "utf8");
    saveAndSetEnv("TEST_V102_PRIMARY_KEY", undefined);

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
  login_password: "V102_PASSWORD"
  backup_latest_path: "${path.join(tempDir, "latest.tar.gz").replace(/\\/g, "/")}"
agy:
  mode: "mock"
  provider: "agy_cli"
  api_base_url: ""
  api_key_env: "TEST_V102_PRIMARY_KEY"
  model: "gemini-4-neon-medium"
  group_model: "gemini-4-hydrogen-medium"
  diary_model: "gemini-4-neon-medium"
  empty_cwd: "${path.join(tempDir, "agy_empty").replace(/\\/g, "/")}"
stickers:
  dir: "${path.join(tempDir, "stickers").replace(/\\/g, "/")}"
diary:
  dir: "${path.join(tempDir, "diaries").replace(/\\/g, "/")}"
`,
      "utf8",
    );

    const fetchLog: Array<{ method: string; url: string; auth: string | null; body?: string }> = [];
    let failModelsEndpoint = false;
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      const hdrs = new Headers(init?.headers);
      const bodyStr = init?.body ? String(init.body) : undefined;
      fetchLog.push({ method, url, auth: hdrs.get("authorization"), body: bodyStr });

      if (url.endsWith("/models")) {
        if (failModelsEndpoint) {
          return new Response("Not Found", { status: 404 });
        }
        return new Response(
          JSON.stringify({
            data: [
              { id: "anthropic/claude-sonnet-4", name: "Claude Sonnet 4" },
              { id: "google/gemini-2.5-pro", name: "Gemini 2.5 Pro" },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.endsWith("/chat/completions")) {
        const parsed = bodyStr ? (JSON.parse(bodyStr) as { model?: string; messages?: Array<{ content?: string }> }) : {};
        const promptContent = parsed.messages?.[0]?.content ?? "";
        return new Response(
          JSON.stringify({
            model: parsed.model ?? "unknown",
            choices: [
              {
                message: {
                  content: promptContent === "hi" ? "OK" : `来自自定义主大脑(${parsed.model})的雪菜回复。`,
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      return new Response("unexpected", { status: 404 });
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
      // 1) 默认 provider=agy_cli 时 /api/v1/models/primary 与 /api/v1/models/agy 均返回 provider="agy_cli"
      expect((await fetch(`${base}/api/v1/models/primary`)).status).toBe(401);
      const mCli = (await (await fetch(`${base}/api/v1/models/primary`, { headers })).json()) as {
        ok: boolean;
        provider: string;
        models: Array<{ id: string }>;
      };
      expect(mCli.ok).toBe(true);
      expect(mCli.provider).toBe("agy_cli");
      expect(mCli.models.length).toBeGreaterThanOrEqual(6);

      // 2) PUT /api/v1/settings 热切换至 openai_compat + 单向写主大脑 API Key
      const SECRET_PRIMARY_KEY = "sk-primary-openrouter-77ab";
      const putRes = await fetch(`${base}/api/v1/settings`, {
        method: "PUT",
        headers,
        body: JSON.stringify({
          agy: {
            provider: "openai_compat",
            api_base_url: "https://openrouter.ai/api/v1/",
            api_key: SECRET_PRIMARY_KEY,
            model: "anthropic/claude-sonnet-4",
          },
        }),
      });
      expect(putRes.status).toBe(200);
      const putText = await putRes.text();
      // 绝不泄露明文 Key
      expect(putText).not.toContain(SECRET_PRIMARY_KEY);
      const putJson = JSON.parse(putText) as {
        settings: {
          agy: {
            provider: string;
            api_base_url: string;
            api_key_configured: boolean;
            api_key_masked: string;
            model: string;
          };
        };
      };
      expect(putJson.settings.agy.provider).toBe("openai_compat");
      expect(putJson.settings.agy.api_base_url).toBe("https://openrouter.ai/api/v1");
      expect(putJson.settings.agy.api_key_configured).toBe(true);
      expect(putJson.settings.agy.api_key_masked).toBe("sk-***77ab");
      expect(putJson.settings.agy.model).toBe("anthropic/claude-sonnet-4");

      // config.yaml 仅持久化非敏感字段，绝不写明文 Key；.env 原子落盘
      const yamlAfter = fs.readFileSync(cfgPath, "utf8");
      expect(yamlAfter).toContain("openai_compat");
      expect(yamlAfter).toContain("https://openrouter.ai/api/v1");
      expect(yamlAfter).not.toContain(SECRET_PRIMARY_KEY);
      const envAfter = fs.readFileSync(envPath, "utf8");
      expect(envAfter).toContain("KEEP_LINE=1");
      expect(envAfter).toContain(`TEST_V102_PRIMARY_KEY=${SECRET_PRIMARY_KEY}`);

      // 3) GET /api/v1/models/primary 自动拉取 OpenAI /models 列表
      const mOai = (await (await fetch(`${base}/api/v1/models/primary?refresh=1`, { headers })).json()) as {
        ok: boolean;
        provider: string;
        fallback: boolean;
        models: Array<{ id: string; label: string }>;
      };
      expect(mOai.ok).toBe(true);
      expect(mOai.provider).toBe("openai_compat");
      expect(mOai.fallback).toBe(false);
      expect(mOai.models.map((x) => x.id)).toEqual([
        "anthropic/claude-sonnet-4",
        "google/gemini-2.5-pro",
      ]);

      // 4) 服务商不支持 /models 时优雅返回空列表不报错
      failModelsEndpoint = true;
      const mEmpty = (await (await fetch(`${base}/api/v1/models/primary?refresh=1`, { headers })).json()) as {
        ok: boolean;
        provider: string;
        fallback: boolean;
        models: Array<{ id: string }>;
      };
      expect(mEmpty.ok).toBe(true);
      expect(mEmpty.provider).toBe("openai_compat");
      expect(mEmpty.fallback).toBe(true);
      expect(mEmpty.models).toEqual([]);

      // 5) POST /api/v1/actions/test-custom-api 支持 target="primary"（不回显 Key）
      const testRes = await fetch(`${base}/api/v1/actions/test-custom-api`, {
        method: "POST",
        headers,
        body: JSON.stringify({ target: "primary" }),
      });
      expect(testRes.status).toBe(200);
      const testText = await testRes.text();
      expect(testText).not.toContain(SECRET_PRIMARY_KEY);
      const testJson = JSON.parse(testText) as { ok: boolean; status: number; model_used: string; reply_preview: string };
      expect(testJson.ok).toBe(true);
      expect(testJson.status).toBe(200);
      expect(testJson.model_used).toBe("anthropic/claude-sonnet-4");
      expect(testJson.reply_preview).toBe("OK");

      // 6) AgyClient.generate() 在 provider=openai_compat 下始终发送完整 prompt、不依赖 --resume
      const genRes = await runtime.agyClient.generate({
        prompt: "FULL_PROMPT_SNOW_SETSUNA",
        deltaPrompt: "DELTA_ONLY_SHOULD_NOT_BE_USED",
        allowSessionReuse: true,
      });
      expect(genRes.usedFallback).toBe(false);
      expect(genRes.usedResume).toBe(false);
      expect(genRes.sessionId).toBeNull();
      expect(genRes.model).toBe("anthropic/claude-sonnet-4");
      expect(genRes.text).toContain("来自自定义主大脑(anthropic/claude-sonnet-4)的雪菜回复");
      const lastChatCall = fetchLog.filter((x) => x.url.endsWith("/chat/completions")).pop();
      expect(lastChatCall?.body).toContain("FULL_PROMPT_SNOW_SETSUNA");
      expect(lastChatCall?.body).not.toContain("DELTA_ONLY_SHOULD_NOT_BE_USED");
    } finally {
      await runtime.stop();
    }
  });
});
