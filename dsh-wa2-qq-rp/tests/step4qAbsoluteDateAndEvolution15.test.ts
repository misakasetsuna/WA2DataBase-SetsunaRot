import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/config.js";
import {
  COMPRESS_SYSTEM_PROMPT,
  CONSOLIDATE_SYSTEM_PROMPT,
  OpenAiCompatMemoryLlmClient,
} from "../src/memory/memoryCompressor.js";
import {
  MAX_ACTIVE_EVOLUTION_NOTES,
  PERSONA_EVOLUTION_SYSTEM_PROMPT,
} from "../src/memory/personaEvolutionService.js";
import { BLOCK_BUDGETS, formatEvolutionNotesBlock } from "../src/prompt/promptBuilder.js";
import { Wa2BotRuntime } from "../src/runtime.js";
import type { PluginConfig } from "../src/types.js";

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
      // ignore cleanup errors on Windows
    }
  }
});

describe("Step 4Q: 记忆卡/画像全链路绝对日期铁律 + 默契自进化上限 15 条", () => {
  it("1. compressTurns 与 consolidateProfileFacts 均注入基准北京时间与绝对日期禁令", async () => {
    expect(COMPRESS_SYSTEM_PROMPT).toContain("【绝对日期铁律】");
    expect(COMPRESS_SYSTEM_PROMPT).toContain("明天");
    expect(CONSOLIDATE_SYSTEM_PROMPT).toContain("【绝对日期铁律】");
    expect(CONSOLIDATE_SYSTEM_PROMPT).toContain("updated_at");
    expect(PERSONA_EVOLUTION_SYSTEM_PROMPT).toContain("【绝对日期铁律】");
    expect(PERSONA_EVOLUTION_SYSTEM_PROMPT).toContain("15 条");

    const capturedBodies: Array<{ messages: Array<{ role: string; content: string }> }> = [];
    const client = new OpenAiCompatMemoryLlmClient({
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "mock-key",
      model: "deepseek-chat",
      fetchImpl: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as {
          messages: Array<{ role: string; content: string }>;
        };
        capturedBodies.push(body);
        const sys = body.messages[0]?.content ?? "";
        if (sys.includes("压卡器")) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      summary: "对方提到 2026-12-25 计划出门吃圣诞晚餐。",
                      tags: ["圣诞晚餐", "2026-12-25"],
                      importance: 75,
                      profileFacts: [],
                    }),
                  },
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    facts: [{ category: "偏好", fact_text: "喜欢冬季散步", weight: 70 }],
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        );
      },
    });

    const nowMs = Date.parse("2026-12-22T04:00:00.000Z"); // 北京时间 2026-12-22 星期二 12:00
    await client.compressTurns(
      [
        {
          turn_id: 1,
          scope: "owner_private",
          logic_date: "2026-12-22",
          role: "user",
          content: "过三天圣诞节想出去吃顿好的",
          archived: 0,
          created_at: "2026-12-22T03:55:00.000Z",
        },
      ],
      nowMs,
    );
    expect(capturedBodies[0].messages[0].content).toContain("【绝对日期铁律】");
    expect(capturedBodies[0].messages[1].content).toContain("【当前基准北京时间】");
    expect(capturedBodies[0].messages[1].content).toContain("2026-12-22");

    await client.consolidateProfileFacts(
      [
        {
          fact_id: 1,
          category: "近期大事",
          fact_text: "明天要答辩",
          weight: 60,
          updated_at: "2026-12-10T00:00:00.000Z",
        },
      ],
      "2026-12-22 星期二 12:00（中午）",
    );
    expect(capturedBodies[1].messages[0].content).toContain("【绝对日期铁律】");
    expect(capturedBodies[1].messages[1].content).toContain("2026-12-22");
  });

  it("2. 默契生效上限支持 15 条：超 15 条淘汰低置信度非置顶项且严格保护 pinned=1，接口返回 max_active=15", async () => {
    expect(MAX_ACTIVE_EVOLUTION_NOTES).toBe(15);
    expect(BLOCK_BUDGETS.personaAndCanon).toBe(1150);

    // 验证 formatEvolutionNotesBlock 封顶 15 条 / 650 字
    const twentyShort = Array.from({ length: 20 }, (_, i) => ({
      category: "相处偏好",
      content: `默契短条目_${i + 1}`,
    }));
    const blockShort = formatEvolutionNotesBlock(twentyShort);
    expect(blockShort.split("\n")).toHaveLength(15);

    const twentyLong = Array.from({ length: 20 }, (_, i) => ({
      category: "语气默契",
      content: `这是一条比较长的默契描述编号${i + 1}用来验证总字数封顶在六百五十字以内不会超标`,
    }));
    const blockLong = formatEvolutionNotesBlock(twentyLong);
    expect(blockLong.length).toBeLessThanOrEqual(650);

    const tempDir = makeTempDir("wa2-step4q-evo15-");
    const cfg: PluginConfig = structuredClone(DEFAULT_CONFIG);
    cfg.owner_qq = "100000001";
    cfg.kb_sqlite_path = "../wa2-kb/cache/smoke_pilot.sqlite";
    cfg.state_db_path = path.join(tempDir, "state.sqlite");
    cfg.diary.dir = path.join(tempDir, "diaries");
    cfg.stickers.dir = path.join(tempDir, "stickers");
    cfg.web.enabled = true;
    cfg.web.host = "127.0.0.1";
    cfg.web.port = 0;
    cfg.web.auth_token = "step4q-token";
    cfg.web.login_password = "step4q-password";

    const nowMs = Date.parse("2026-12-22T04:00:00.000Z");
    let capturedEvoPrompt = "";
    const runtime = new Wa2BotRuntime(cfg, {
      now: () => nowMs,
      evolutionLlmClient: {
        async evolveNotes(userPrompt) {
          capturedEvoPrompt = userPrompt;
          // 返回 18 条不同置信度的候选
          return Array.from({ length: 18 }, (_, i) => ({
            category: "相处偏好",
            content: `自动提炼默契_${i + 1}`,
            confidence: 95 - i * 2, // 95, 93, ..., 61
          }));
        },
      },
    });

    await runtime.start();
    try {
      const base = `http://127.0.0.1:${runtime.diaryWebServer!.getBoundPort()}`;
      const authHeaders = {
        authorization: "Bearer step4q-token",
        "content-type": "application/json",
      };

      // 先置顶 2 条核心默契
      runtime.stateDb.insertEvolutionNote({
        category: "避雷点",
        content: "置顶核心A：绝不用客服腔",
        status: "active",
        pinned: true,
        confidence: 95,
      });
      runtime.stateDb.insertEvolutionNote({
        category: "语气默契",
        content: "置顶核心B：聊番剧可以自然吐槽",
        status: "active",
        pinned: true,
        confidence: 95,
      });

      const getRes = await fetch(`${base}/api/v1/persona/evolution`, { headers: authHeaders });
      expect(getRes.status).toBe(200);
      const getJson = (await getRes.json()) as { max_active: number };
      expect(getJson.max_active).toBe(15);

      const runRes = await fetch(`${base}/api/v1/persona/evolution/run`, {
        method: "POST",
        headers: authHeaders,
      });
      expect(runRes.status).toBe(200);
      const runJson = (await runRes.json()) as {
        evolved: boolean;
        max_active: number;
        items: Array<{ content: string; status: string; pinned: number; confidence: number }>;
      };
      expect(runJson.evolved).toBe(true);
      expect(runJson.max_active).toBe(15);
      expect(capturedEvoPrompt).toContain("current_beijing_time");
      expect(capturedEvoPrompt).toContain("2026-12-22");

      const active = runJson.items.filter((i) => i.status === "active");
      expect(active).toHaveLength(15); // 2 条置顶 + 13 条最高置信度非置顶
      expect(active.some((i) => i.content === "置顶核心A：绝不用客服腔" && i.pinned === 1)).toBe(true);
      expect(active.some((i) => i.content === "置顶核心B：聊番剧可以自然吐槽" && i.pinned === 1)).toBe(true);
      expect(active.some((i) => i.content === "自动提炼默契_1")).toBe(true);
      expect(active.some((i) => i.content === "自动提炼默契_13")).toBe(true);
      // 置信度最低的 14..18 已被淘汰
      expect(active.some((i) => i.content === "自动提炼默契_18")).toBe(false);
    } finally {
      await runtime.stop();
    }
  });
});
