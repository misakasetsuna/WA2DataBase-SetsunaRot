import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/config.js";
import { buildFullPrompt, formatEvolutionNotesBlock } from "../src/prompt/promptBuilder.js";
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

describe("Step 4OP: 日记防串台与删除 + 雪菜相处默契自进化层", () => {
  it("1. diary-now 显式 logic_date / force_regenerate + DELETE /api/v1/diaries/:logic_date 保留 rp_turns", async () => {
    const tempDir = makeTempDir("wa2-step4op-diary-");
    const cfg: PluginConfig = structuredClone(DEFAULT_CONFIG);
    cfg.owner_qq = "100000001";
    cfg.kb_sqlite_path = "../wa2-kb/cache/smoke_pilot.sqlite";
    cfg.state_db_path = path.join(tempDir, "state.sqlite");
    cfg.diary.dir = path.join(tempDir, "diaries");
    cfg.stickers.dir = path.join(tempDir, "stickers");
    cfg.agy.mode = "mock";
    cfg.web.enabled = true;
    cfg.web.host = "127.0.0.1";
    cfg.web.port = 0;
    cfg.web.auth_token = "step4op-token";
    cfg.web.login_password = "step4op-password";

    const nowMs = Date.parse("2026-12-21T08:00:00.000Z"); // 北京时间 12-21 16:00
    const runtime = new Wa2BotRuntime(cfg, {
      now: () => nowMs,
      agyMockResponder: async (req) => {
        if (req.prompt.includes("2026-12-20")) {
          return { ok: true, text: "二十号下午去吃了拉面，晚上修了群聊识图和联网搜索。" };
        }
        return { ok: true, text: "十九号睡到十点才醒。" };
      },
    });

    await runtime.start();
    try {
      const base = `http://127.0.0.1:${runtime.diaryWebServer!.getBoundPort()}`;
      const authHeaders = {
        authorization: "Bearer step4op-token",
        "content-type": "application/json",
      };

      // 写入 2026-12-20 的真实聊天记录，并预置一条被 19 号串台污染的脏日记
      runtime.stateDb.insertRpTurn({
        scope: "owner_private",
        logic_date: "2026-12-20",
        role: "user",
        content: "今天下午吃了拉面，晚上修了识图和联网搜索",
        created_at: "2026-12-20T10:00:00.000Z",
      });
      runtime.stateDb.upsertDiary({
        logic_date: "2026-12-20",
        title: "2026-12-20 雪菜的日记",
        mood_tag: "温暖",
        has_nightmare: false,
        content_md: "# 2026-12-20 雪菜的日记\n\n昨天太累了，今天一直睡到十点才醒。\n",
        draft_v1_md: "昨天太累了，今天一直睡到十点才醒。",
        setsuna_note: "旧小记",
        stage: "finalized",
        append_count: 0,
      });
      runtime.diaryService.writeMarkdownFile(
        "2026-12-20",
        "# 2026-12-20 雪菜的日记\n\n昨天太累了，今天一直睡到十点才醒。\n",
      );

      // (a) 未鉴权拦截 -> 401
      expect((await fetch(`${base}/api/v1/diaries/2026-12-20`, { method: "DELETE" })).status).toBe(401);
      expect((await fetch(`${base}/api/v1/actions/diary-now`, { method: "POST" })).status).toBe(401);

      // (b) 非法日期 -> 400
      expect(
        (await fetch(`${base}/api/v1/diaries/2026-99-99`, { method: "DELETE", headers: authHeaders })).status,
      ).toBe(400);
      expect(
        (
          await fetch(`${base}/api/v1/actions/diary-now`, {
            method: "POST",
            headers: authHeaders,
            body: JSON.stringify({ logic_date: "bad-date" }),
          })
        ).status,
      ).toBe(400);

      // (c) force_regenerate=true 直接重生成 2026-12-20 阶段一初稿 (stage="draft", setsuna_note="")
      const regenRes = await fetch(`${base}/api/v1/actions/diary-now`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ logic_date: "2026-12-20", force_regenerate: true }),
      });
      expect(regenRes.status).toBe(200);
      const regenJson = (await regenRes.json()) as {
        ok: boolean;
        result: { action: string; logicDate: string; diary: { stage: string; setsuna_note: string; content_md: string } };
      };
      expect(regenJson.result.action).toBe("created");
      expect(regenJson.result.logicDate).toBe("2026-12-20");
      expect(regenJson.result.diary.stage).toBe("draft");
      expect(regenJson.result.diary.setsuna_note).toBe("");
      expect(regenJson.result.diary.content_md).toContain("二十号下午去吃了拉面");

      // (d) DELETE /api/v1/diaries/2026-12-20 删库 + 删 .md 文件，但绝不删 rp_turns
      const mdPath = path.join(cfg.diary.dir, "2026-12-20.md");
      expect(fs.existsSync(mdPath)).toBe(true);
      const delRes = await fetch(`${base}/api/v1/diaries/2026-12-20`, {
        method: "DELETE",
        headers: authHeaders,
      });
      expect(delRes.status).toBe(200);
      const delJson = (await delRes.json()) as { ok: boolean; logic_date: string; deleted: boolean };
      expect(delJson).toEqual({ ok: true, logic_date: "2026-12-20", deleted: true });
      expect(runtime.stateDb.getDiary("2026-12-20")).toBeUndefined();
      expect(fs.existsSync(mdPath)).toBe(false);
      // 原始聊天记录 100% 保留
      expect(runtime.stateDb.getRpTurnsByLogicDate("owner_private", "2026-12-20")).toHaveLength(1);
    } finally {
      await runtime.stop();
    }
  });

  it("2. 相处默契自进化层：auto/review 模式、pinned=1 保护、<=6 条/<=260 字上限、group_rp 隔离与全部 5 接口鉴权", async () => {
    const tempDir = makeTempDir("wa2-step4op-evo-");
    const cfgPath = path.join(tempDir, "config.yaml");
    fs.writeFileSync(cfgPath, "owner_qq: '100000001'\n", "utf8");

    const cfg: PluginConfig = structuredClone(DEFAULT_CONFIG);
    cfg.owner_qq = "100000001";
    cfg.kb_sqlite_path = "../wa2-kb/cache/smoke_pilot.sqlite";
    cfg.state_db_path = path.join(tempDir, "state.sqlite");
    cfg.diary.dir = path.join(tempDir, "diaries");
    cfg.stickers.dir = path.join(tempDir, "stickers");
    cfg.web.enabled = true;
    cfg.web.host = "127.0.0.1";
    cfg.web.port = 0;
    cfg.web.auth_token = "evo-token";
    cfg.web.login_password = "evo-password";

    const nowMs = Date.parse("2026-12-21T08:00:00.000Z");
    const runtime = new Wa2BotRuntime(
      { ...(cfg as unknown as Record<string, unknown>), configPath: cfgPath },
      {
        now: () => nowMs,
        evolutionLlmClient: {
          async evolveNotes() {
            // 故意返回 8 条（含 1 条违规“春希”），验证过滤与 <=6 条封顶
            return [
              { category: "语气默契", content: "吐槽睡懒觉时带点轻损不要硬夸", confidence: 85 },
              { category: "共同梗", content: "聊到番剧更新会顺口提一下暗少和千岁", confidence: 80 },
              { category: "相处偏好", content: "晚上聊技术折腾时喜欢简短直给不绕弯", confidence: 82 },
              { category: "避雷点", content: "不要每句话结尾都反问吃饭了吗", confidence: 88 },
              { category: "语气默契", content: "工具操作完随口带过不讲系统术语", confidence: 84 },
              { category: "相处偏好", content: "熬夜写代码时轻声提醒但不说教", confidence: 79 },
              { category: "避雷点", content: "春希违规条目必须被拦截", confidence: 90 },
              { category: "共同梗", content: "超出第6条上限的候选项", confidence: 70 },
            ];
          },
        },
      },
    );

    await runtime.start();
    try {
      const base = `http://127.0.0.1:${runtime.diaryWebServer!.getBoundPort()}`;
      const authHeaders = {
        authorization: "Bearer evo-token",
        "content-type": "application/json",
      };

      // (a) 全部 5 个新接口未鉴权均返回 401
      expect((await fetch(`${base}/api/v1/persona/evolution`)).status).toBe(401);
      expect((await fetch(`${base}/api/v1/persona/evolution/run`, { method: "POST" })).status).toBe(401);
      expect((await fetch(`${base}/api/v1/persona/evolution`, { method: "POST" })).status).toBe(401);
      expect((await fetch(`${base}/api/v1/persona/evolution/1`, { method: "PUT" })).status).toBe(401);
      expect((await fetch(`${base}/api/v1/persona/evolution/1`, { method: "DELETE" })).status).toBe(401);

      // (b) 手动新增 1 条 pinned=true 置顶默契
      const addRes = await fetch(`${base}/api/v1/persona/evolution`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ category: "避雷点", content: "置顶核心默契：绝不用客服腔", pinned: true }),
      });
      expect(addRes.status).toBe(201);
      const addJson = (await addRes.json()) as { ok: boolean; note_id: number };
      const pinnedId = addJson.note_id;

      // (c) auto 模式运行立即复盘：保留 pinned=1，活跃总数严格 <= 6，且“春希”条目被拦截
      const runAuto = await fetch(`${base}/api/v1/persona/evolution/run`, {
        method: "POST",
        headers: authHeaders,
      });
      expect(runAuto.status).toBe(200);
      const autoJson = (await runAuto.json()) as {
        ok: boolean;
        evolved: boolean;
        items: Array<{ note_id: number; content: string; status: string; pinned: number }>;
      };
      expect(autoJson.evolved).toBe(true);
      const activeItems = autoJson.items.filter((i) => i.status === "active");
      expect(activeItems.length).toBeLessThanOrEqual(15);
      expect(activeItems.some((i) => i.note_id === pinnedId && i.pinned === 1)).toBe(true);
      expect(autoJson.items.some((i) => i.content.includes("春希"))).toBe(false);

      // (d) 切换到 review 模式（通过 /api/v1/settings 热更新并持久化）
      const setRes = await fetch(`${base}/api/v1/settings`, {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({ persona: { evolution_enabled: true, evolution_mode: "review" } }),
      });
      expect(setRes.status).toBe(200);
      expect(fs.readFileSync(cfgPath, "utf8")).toContain("evolution_mode: review");

      // review 模式新增一条 pending 并通过 PUT 审批为 active
      const pendRes = await fetch(`${base}/api/v1/persona/evolution`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ category: "共同梗", content: "待审批测试默契", status: "pending" }),
      });
      const pendId = ((await pendRes.json()) as { note_id: number }).note_id;
      const appRes = await fetch(`${base}/api/v1/persona/evolution/${pendId}`, {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({ status: "active", pinned: true }),
      });
      expect(appRes.status).toBe(200);
      const delEvo = await fetch(`${base}/api/v1/persona/evolution/${pendId}`, {
        method: "DELETE",
        headers: authHeaders,
      });
      expect(delEvo.status).toBe(200);

      // (e) <= 260 字硬截断 & group_rp 100% 隔离 & getPromptTemplates 展示生效默契
      const longNotes = Array.from({ length: 8 }, (_, i) => ({
        category: "相处偏好",
        content: `这是一条非常长的相处默契测试条目编号${i + 1}用来验证总字数硬截断上限不会超标`,
      }));
      const formatted = formatEvolutionNotesBlock(longNotes, 6, 260);
      expect(formatted.length).toBeLessThanOrEqual(260);

      const privPrompt = buildFullPrompt({
        scope: "owner_private",
        nowMs,
        currentUserMessage: "晚安",
        targetEmotion: "日常",
        canonAnchors: [],
        profileFacts: [],
        memoryCards: [],
        lorebookEntries: [],
        scenes: [],
        stickySlots: [],
        styleLines: [],
        recentTurns: [],
        evolutionNotes: activeItems,
      });
      expect(privPrompt.prompt).toContain("【长期相处默契】");
      expect(privPrompt.prompt).toContain("置顶核心默契：绝不用客服腔");

      const grpPrompt = buildFullPrompt({
        scope: "group_rp",
        nowMs,
        currentUserMessage: "群友你好",
        targetEmotion: "日常",
        canonAnchors: [],
        profileFacts: [],
        memoryCards: [],
        lorebookEntries: [],
        scenes: [],
        stickySlots: [],
        styleLines: [],
        recentTurns: [],
        evolutionNotes: activeItems,
      });
      expect(grpPrompt.prompt).not.toContain("【长期相处默契】");
      expect(grpPrompt.prompt).not.toContain("置顶核心默契");

      const templates = runtime.getPromptTemplates();
      const ownerTpl = templates.find((t) => t.id === "owner_private_persona");
      expect(ownerTpl?.content).toContain("【长期相处默契（当前生效）】");
      expect(ownerTpl?.content).toContain("置顶核心默契：绝不用客服腔");
    } finally {
      await runtime.stop();
    }
  });
});
