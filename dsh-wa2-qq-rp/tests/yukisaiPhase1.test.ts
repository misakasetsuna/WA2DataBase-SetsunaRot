import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/config.js";
import { StateDb } from "../src/db/stateDb.js";
import { HARUKI_FORBIDDEN_RE } from "../src/output/postCheck.js";
import { Wa2BotRuntime } from "../src/runtime.js";
import { BangumiService } from "../src/tools/bangumiService.js";
import { LocalMockTransport } from "../src/transport/localMockTransport.js";
import type { PluginConfig } from "../src/types.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createBaseConfig(tempDir: string): PluginConfig {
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
  cfg.web.auth_token = "yukisai-phase1-token";
  cfg.web.login_password = "yukisai-phase1-password";
  return cfg;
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

describe("Yukisai Phase 1: 两阶段日记 / App 备用聊天 / Bangumi / 中转同步 / 鉴权", () => {
  it("1. StateDb 幂等迁移：老库缺失 draft_v1_md / setsuna_note / stage 时自动 ALTER TABLE 且老数据默认 finalized", () => {
    const tempDir = makeTempDir("yukisai-migrate-");
    const dbPath = path.join(tempDir, "legacy.sqlite");

    // 构造旧版 diaries 表（无 draft_v1_md / setsuna_note / stage 列）
    const rawDb = new DatabaseSync(dbPath);
    rawDb.exec(`
      CREATE TABLE diaries (
        logic_date TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        mood_tag TEXT NOT NULL,
        has_nightmare INTEGER NOT NULL DEFAULT 0,
        content_md TEXT NOT NULL,
        append_count INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );
      INSERT INTO diaries (logic_date, title, mood_tag, has_nightmare, content_md, append_count, updated_at)
      VALUES ('2026-12-10', '2026-12-10 雪菜的日记', '温暖', 0, '# 2026-12-10 雪菜的日记\n\n老日记正文\n\n---\n\n### 雪菜小记\n\n老小记', 0, '2026-12-10T15:00:00.000Z');
    `);
    rawDb.close();

    // 首次打开触发迁移，二次打开保持幂等
    const db1 = new StateDb(dbPath);
    const cols = (db1.raw.prepare("PRAGMA table_info(diaries)").all() as Array<{ name: string }>).map(
      (c) => c.name,
    );
    expect(cols).toContain("draft_v1_md");
    expect(cols).toContain("setsuna_note");
    expect(cols).toContain("stage");

    const row = db1.getDiary("2026-12-10");
    expect(row).toBeDefined();
    expect(row!.stage).toBe("finalized");
    expect(row!.draft_v1_md).toBeNull();
    db1.close();

    const db2 = new StateDb(dbPath);
    expect(db2.getDiary("2026-12-10")?.stage).toBe("finalized");
    db2.close();
  });

  it("2. 两阶段写日记全闭环：trigger 生成 draft + draft_v1_md -> POST /generate-note 对比 V1/V2 产出 finalized + setsuna_note + 日记补充记忆卡", async () => {
    const tempDir = makeTempDir("yukisai-diary-");
    const cfg = createBaseConfig(tempDir);
    const nowMs = Date.parse("2026-12-19T14:30:00.000Z"); // 22:30 CST
    let capturedNotePrompt = "";

    const runtime = new Wa2BotRuntime(cfg, {
      now: () => nowMs,
      agyMockResponder: async (req) => {
        if (req.prompt.includes("Diarium")) {
          return {
            ok: true,
            text: "上午去图书馆写完了实验报告。\n\n下午在宿舍调了一下后端接口。",
          };
        }
        capturedNotePrompt = req.prompt;
        return {
          ok: true,
          text: "春希晚上居然还悄悄去操场跑了五公里呀，白天聊天的时候可一句都没提。不过看你把报告和接口都收拾妥当了，今晚就别再熬夜了，早点睡吧。",
        };
      },
      rewriteClient: {
        async rewriteWithoutHaruki(text: string): Promise<string> {
          return text.replace(/春希/g, "你");
        },
      },
    });

    await runtime.start();
    try {
      const base = `http://127.0.0.1:${runtime.diaryWebServer!.getBoundPort()}`;
      const auth = {
        authorization: `Bearer ${cfg.web.auth_token}`,
        "content-type": "application/json",
      };

      for (let i = 1; i <= 3; i += 1) {
        runtime.stateDb.insertRpTurn({
          scope: "owner_private",
          logic_date: "2026-12-19",
          role: "user",
          content: `白天的对话 ${i}`,
          created_at: new Date(nowMs - (5 - i) * 60_000).toISOString(),
        });
      }

      // 阶段一：仅生成 V1 初稿
      const trig = await runtime.diaryService.trigger("manual", {
        logicDate: "2026-12-19",
        nowMs,
      });
      expect(trig.action).toBe("created");
      expect(trig.diary!.stage).toBe("draft");
      expect(trig.diary!.draft_v1_md).toContain("上午去图书馆写完了实验报告。");
      expect(trig.diary!.setsuna_note).toBe("");
      expect(trig.diary!.content_md).not.toContain("### 雪菜小记");

      // 查询列表与详情：均应携带 stage 与 has_setsuna_note / draft_v1_md / pure_user_text / setsuna_note
      const listDraftRes = await fetch(`${base}/api/v1/diaries?month=2026-12`, { headers: auth });
      expect(listDraftRes.status).toBe(200);
      const listDraftJson = (await listDraftRes.json()) as {
        items: Array<{ logic_date: string; stage: string; has_setsuna_note: boolean }>;
      };
      expect(listDraftJson.items[0].stage).toBe("draft");
      expect(listDraftJson.items[0].has_setsuna_note).toBe(false);

      const detailDraftRes = await fetch(`${base}/api/v1/diaries/2026-12-19`, { headers: auth });
      expect(detailDraftRes.status).toBe(200);
      const detailDraftJson = (await detailDraftRes.json()) as {
        diary: {
          stage: string;
          draft_v1_md: string;
          pure_user_text: string;
          setsuna_note: string;
        };
      };
      expect(detailDraftJson.diary.stage).toBe("draft");
      expect(detailDraftJson.diary.draft_v1_md).toContain("上午去图书馆写完了实验报告。");
      expect(detailDraftJson.diary.pure_user_text).toContain("下午在宿舍调了一下后端接口。");
      expect(detailDraftJson.diary.setsuna_note).toBe("");

      // 阶段二：传入修改补充后的 V2，生成雪菜小记并沉淀补充记忆卡
      const v2Text =
        "上午去图书馆写完了实验报告。\n\n下午在宿舍调了一下后端接口。\n\n晚上八点独自去操场跑了五公里，吹着晚风感觉整个人轻松了不少。";
      const genRes = await fetch(`${base}/api/v1/diaries/2026-12-19/generate-note`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ user_text: v2Text }),
      });
      expect(genRes.status).toBe(200);
      const genJson = (await genRes.json()) as {
        ok: boolean;
        diary: {
          logic_date: string;
          stage: string;
          draft_v1_md: string;
          pure_user_text: string;
          setsuna_note: string;
          content_md: string;
          updated_at: string;
        };
      };
      expect(genJson.ok).toBe(true);
      expect(genJson.diary.stage).toBe("finalized");
      expect(genJson.diary.draft_v1_md).toContain("上午去图书馆写完了实验报告。");
      expect(genJson.diary.pure_user_text).toBe(v2Text);
      expect(genJson.diary.setsuna_note).toContain("五公里");
      expect(HARUKI_FORBIDDEN_RE.test(genJson.diary.setsuna_note)).toBe(false);
      expect(genJson.diary.content_md).toContain("### 雪菜小记");

      // Prompt 应同时包含 V1 与 V2
      expect(capturedNotePrompt).toContain("修改前初稿 V1");
      expect(capturedNotePrompt).toContain("用户定稿正文 V2");
      expect(capturedNotePrompt).toContain("操场跑了五公里");

      // 磁盘 .md 已同步更新
      const diskMd = fs.readFileSync(path.join(cfg.diary.dir, "2026-12-19.md"), "utf8");
      expect(diskMd).toContain("操场跑了五公里");
      expect(diskMd).toContain("### 雪菜小记");

      // 自动写入 importance=75 的「日记补充」记忆卡
      const cards = runtime.stateDb.getMemoryCardsByLogicDate("2026-12-19");
      const supplementCard = cards.find((c) => c.summary.includes("日记补充"));
      expect(supplementCard).toBeDefined();
      expect(supplementCard!.importance).toBe(75);
      expect(supplementCard!.summary).toContain("操场跑了五公里");

      // 列表接口现返回 finalized + has_setsuna_note: true
      const listFinalRes = await fetch(`${base}/api/v1/diaries?month=2026-12`, { headers: auth });
      const listFinalJson = (await listFinalRes.json()) as {
        items: Array<{ logic_date: string; stage: string; has_setsuna_note: boolean }>;
      };
      expect(listFinalJson.items[0].stage).toBe("finalized");
      expect(listFinalJson.items[0].has_setsuna_note).toBe(true);
    } finally {
      await runtime.stop();
    }
  });

  it("3. App 备用聊天接口：共享 owner_private 上下文、支持图片与 /wa2 考据、绕过 OneBot 推送、历史支持分页", async () => {
    const tempDir = makeTempDir("yukisai-chat-");
    const cfg = createBaseConfig(tempDir);
    fs.mkdirSync(cfg.stickers.dir, { recursive: true });
    fs.writeFileSync(path.join(cfg.stickers.dir, "setsuna_happy_smile.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    let nowMs = Date.parse("2026-12-19T13:00:00.000Z");
    const transport = new LocalMockTransport();
    const runtime = new Wa2BotRuntime(cfg, {
      transport,
      now: () => nowMs,
      stickerRng: () => 0.0, // 稳定触发贴纸
      deliveryDelayScale: 0,
      visionClient: {
        async describeImage() {
          return "窗外下着细雨的校园操场";
        },
      },
      routerClient: {
        async completeJson() {
          return JSON.stringify({
            target_emotion: "happy",
            need_scene_rag: false,
            search_keywords: [],
            topic_shifted: false,
            nightmare_relevance: 0,
            direct_nightmare_inquiry: false,
            need_web_search: false,
            web_query: "",
            is_goodnight_intent: false,
            reminder_action: { type: "none" },
            bangumi_action: { type: "none" },
          });
        },
      },
      fallbackClient: {
        async completeText() {
          return "IC 篇学园祭在 2007 年 11 月。";
        },
      },
      agyMockResponder: async (req) => {
        if (req.prompt.includes("操场")) {
          return { ok: true, text: "哇，下雨天的操场看起来好安静呀。记得带伞别着凉了。" };
        }
        return { ok: true, text: "嗯嗯，我在呢。刚才也在想你今天忙完没有。" };
      },
    });

    await runtime.start();
    try {
      const base = `http://127.0.0.1:${runtime.diaryWebServer!.getBoundPort()}`;
      const auth = {
        authorization: `Bearer ${cfg.web.auth_token}`,
        "content-type": "application/json",
      };

      // 先插入一条 QQ 侧的历史私聊，验证与 App 共享同一 owner_private 上下文
      runtime.stateDb.insertRpTurn({
        scope: "owner_private",
        logic_date: "2026-12-19",
        role: "user",
        content: "QQ 上先发的一句招呼",
        created_at: new Date(nowMs - 60_000).toISOString(),
      });

      // 发送文字消息
      const send1Res = await fetch(`${base}/api/v1/chat/send`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ text: "雪菜，我用新 App 来找你聊天啦" }),
      });
      expect(send1Res.status).toBe(200);
      const send1 = (await send1Res.json()) as {
        ok: boolean;
        replies: string[];
        sticker: { filename: string; url: string } | null;
        user_turn_id: number;
        assistant_turn_ids: number[];
        created_at: string;
      };
      expect(send1.ok).toBe(true);
      expect(send1.replies.length).toBeGreaterThanOrEqual(1);
      expect(send1.replies.join("")).toContain("我在呢");
      expect(send1.user_turn_id).toBeGreaterThan(0);
      expect(send1.assistant_turn_ids.length).toBe(1);
      expect(send1.sticker).toEqual({
        filename: "setsuna_happy_smile.png",
        url: "/api/v1/stickers/file/setsuna_happy_smile.png",
      });
      // 严禁推送到 OneBot
      expect(transport.sentMessages.length).toBe(0);

      // 发送带图消息（走 MediaProcessor 识图）
      nowMs += 5000;
      const tinyPngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]).toString("base64");
      const send2Res = await fetch(`${base}/api/v1/chat/send`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({
          text: "你看外面",
          image_base64: `data:image/png;base64,${tinyPngB64}`,
          image_mime: "image/png",
        }),
      });
      expect(send2Res.status).toBe(200);
      const send2 = (await send2Res.json()) as { ok: boolean; replies: string[] };
      expect(send2.replies.join("")).toContain("操场");

      // 查询聊天历史与向上分页（turn_id ASC）
      const hist1Res = await fetch(`${base}/api/v1/chat/history?limit=2`, { headers: auth });
      expect(hist1Res.status).toBe(200);
      const hist1 = (await hist1Res.json()) as {
        ok: boolean;
        items: Array<{ turn_id: number; role: string; content: string; has_media: boolean }>;
        has_more: boolean;
      };
      expect(hist1.ok).toBe(true);
      expect(hist1.items.length).toBe(2);
      expect(hist1.items[0].turn_id).toBeLessThan(hist1.items[1].turn_id);
      expect(hist1.has_more).toBe(true);

      const hist2Res = await fetch(
        `${base}/api/v1/chat/history?limit=10&before_id=${hist1.items[0].turn_id}`,
        { headers: auth },
      );
      const hist2 = (await hist2Res.json()) as {
        ok: boolean;
        items: Array<{ turn_id: number; content: string }>;
        has_more: boolean;
      };
      expect(hist2.items.some((it) => it.content === "QQ 上先发的一句招呼")).toBe(true);
      expect(hist2.has_more).toBe(false);

      // /wa2 考据命令直通（不污染 rp_turns）
      const turnsBeforeQa = runtime.stateDb.getRecentRpTurns("owner_private", 50).length;
      const qaRes = await fetch(`${base}/api/v1/chat/send`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ text: "/wa2 学园祭是什么时候" }),
      });
      expect(qaRes.status).toBe(200);
      const qaJson = (await qaRes.json()) as { ok: boolean; replies: string[]; user_turn_id: number };
      expect(qaJson.ok).toBe(true);
      expect(qaJson.replies[0]).toContain("2007");
      expect(qaJson.user_turn_id).toBe(0);
      expect(runtime.stateDb.getRecentRpTurns("owner_private", 50).length).toBe(turnsBeforeQa);

      // 空请求与超大图片（>5MB）-> 400
      const emptyRes = await fetch(`${base}/api/v1/chat/send`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({}),
      });
      expect(emptyRes.status).toBe(400);

      const oversizedB64 = Buffer.alloc(5 * 1024 * 1024 + 16, 0x41).toString("base64");
      const bigRes = await fetch(`${base}/api/v1/chat/send`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ image_base64: oversizedB64 }),
      });
      expect(bigRes.status).toBe(400);
    } finally {
      await runtime.stop();
    }
  });

  it("4. Bangumi 结构化在看列表接口：未配置返回 configured=false，已配置返回完整进度结构", async () => {
    const tempDir = makeTempDir("yukisai-bgm-");
    const cfgUnconf = createBaseConfig(tempDir);
    const nowMs = Date.parse("2026-12-19T12:00:00.000Z");

    // 4A. 未配置令牌
    const prevEnv = process.env.BANGUMI_ACCESS_TOKEN;
    delete process.env.BANGUMI_ACCESS_TOKEN;
    try {
      const rtUnconf = new Wa2BotRuntime(cfgUnconf, { now: () => nowMs });
      await rtUnconf.start();
      try {
        const base = `http://127.0.0.1:${rtUnconf.diaryWebServer!.getBoundPort()}`;
        const res = await fetch(`${base}/api/v1/bangumi/watching`, {
          headers: { authorization: `Bearer ${cfgUnconf.web.auth_token}` },
        });
        expect(res.status).toBe(200);
        const json = (await res.json()) as { ok: boolean; configured: boolean; items: unknown[] };
        expect(json).toEqual({ ok: true, configured: false, items: [] });
      } finally {
        await rtUnconf.stop();
      }
    } finally {
      if (prevEnv !== undefined) process.env.BANGUMI_ACCESS_TOKEN = prevEnv;
    }

    // 4B. 已配置令牌（mock Bangumi REST v0）
    const tempDir2 = makeTempDir("yukisai-bgm-ok-");
    const cfgOk = createBaseConfig(tempDir2);
    const tempStateDb = new StateDb(path.join(tempDir2, "bgm_state.sqlite"));
    const mockFetch: typeof fetch = async (urlInput) => {
      const url = String(urlInput);
      if (url.endsWith("/me")) {
        return new Response(JSON.stringify({ username: "setsuna_fan" }), { status: 200 });
      }
      if (url.includes("/users/setsuna_fan/collections?")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                subject_id: 5001,
                ep_status: 2,
                subject: {
                  name: "WHITE ALBUM2",
                  name_cn: "白色相簿2",
                  eps: 13,
                  images: { common: "https://lain.bgm.tv/pic/cover/c/wa2.jpg" },
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/users/-/collections/5001/episodes")) {
        return new Response(
          JSON.stringify({
            data: [
              { episode: { id: 101, sort: 1, ep: 1, airdate: "2026-12-01" }, type: 2 },
              { episode: { id: 102, sort: 2, ep: 2, airdate: "2026-12-08" }, type: 2 },
              { episode: { id: 103, sort: 3, ep: 3, airdate: "2026-12-15" }, type: 0 },
              { episode: { id: 104, sort: 4, ep: 4, airdate: "2026-12-22" }, type: 0 },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    const mockBgm = new BangumiService({
      stateDb: tempStateDb,
      accessToken: "mock-bgm-token",
      accessTokenEnv: "UNSET_MOCK_BGM_ENV",
      fetchImpl: mockFetch,
      now: () => nowMs,
    });

    const rtOk = new Wa2BotRuntime(cfgOk, { bangumiService: mockBgm, now: () => nowMs });
    await rtOk.start();
    try {
      const base = `http://127.0.0.1:${rtOk.diaryWebServer!.getBoundPort()}`;
      const res = await fetch(`${base}/api/v1/bangumi/watching`, {
        headers: { authorization: `Bearer ${cfgOk.web.auth_token}` },
      });
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        ok: boolean;
        configured: boolean;
        items: Array<{
          subject_id: number;
          name: string;
          name_cn: string;
          image: string;
          watched_eps: number;
          total_eps: number;
          aired_eps: number;
          unwatched_aired_sorts: number[];
          next_sort: number | null;
          status_label: string;
        }>;
      };
      expect(json.ok).toBe(true);
      expect(json.configured).toBe(true);
      expect(json.items).toHaveLength(1);
      expect(json.items[0]).toEqual({
        subject_id: 5001,
        name: "WHITE ALBUM2",
        name_cn: "白色相簿2",
        image: "https://lain.bgm.tv/pic/cover/c/wa2.jpg",
        cover_proxy_url: `/api/v1/bangumi/cover?url=${encodeURIComponent("https://lain.bgm.tv/pic/cover/c/wa2.jpg")}`,
        watched_eps: 2,
        total_eps: 13, // Math.max(4, 13)
        aired_eps: 3,
        unwatched_aired_sorts: [3],
        next_sort: 3,
        status_label: "已更新未看：第3话",
      });
    } finally {
      await rtOk.stop();
      tempStateDb.close();
    }
  });

  it("5. 中转同步全闭环（PUT/GET/manifest/DELETE）+ 路径穿越 400 + 全部新接口未鉴权 401", async () => {
    const tempDir = makeTempDir("yukisai-sync-");
    const cfg = createBaseConfig(tempDir);
    const runtime = new Wa2BotRuntime(cfg);

    await runtime.start();
    try {
      const base = `http://127.0.0.1:${runtime.diaryWebServer!.getBoundPort()}`;
      const authHeader = { authorization: `Bearer ${cfg.web.auth_token}` };

      // 5A. 全部新增接口未携带 Token/Cookie 均必须返回 401
      const unauthChecks: Array<{ method: string; url: string; body?: string }> = [
        { method: "POST", url: `${base}/api/v1/diaries/2026-12-19/generate-note`, body: "{}" },
        { method: "GET", url: `${base}/api/v1/chat/history` },
        { method: "POST", url: `${base}/api/v1/chat/send`, body: JSON.stringify({ text: "hi" }) },
        { method: "GET", url: `${base}/api/v1/bangumi/watching` },
        { method: "GET", url: `${base}/api/v1/sync/manifest` },
        { method: "PUT", url: `${base}/api/v1/sync/file?path=2026/12/2026-12-19.md`, body: "hi" },
        { method: "GET", url: `${base}/api/v1/sync/file?path=2026/12/2026-12-19.md` },
        { method: "DELETE", url: `${base}/api/v1/sync/file?path=2026/12/2026-12-19.md` },
      ];
      for (const chk of unauthChecks) {
        const res = await fetch(chk.url, { method: chk.method, body: chk.body });
        expect(res.status, `${chk.method} ${chk.url}`).toBe(401);
      }

      // 5B. 路径穿越与非法路径一律 400
      const badPaths = [
        "../secret.md",
        "2026/12/../../etc/passwd",
        "2026/12/assets/2026-12-19/..",
        "2026/12/assets/2026-12-19/.",
        "/etc/passwd",
        "2026/12/assets/2026-12-19/has space.jpg",
        "not-a-valid-path.md",
      ];
      for (const bad of badPaths) {
        const rPut = await fetch(`${base}/api/v1/sync/file?path=${encodeURIComponent(bad)}`, {
          method: "PUT",
          headers: authHeader,
          body: "x",
        });
        expect(rPut.status, `PUT bad path ${bad}`).toBe(400);

        const rGet = await fetch(`${base}/api/v1/sync/file?path=${encodeURIComponent(bad)}`, {
          headers: authHeader,
        });
        expect(rGet.status, `GET bad path ${bad}`).toBe(400);

        const rDel = await fetch(`${base}/api/v1/sync/file?path=${encodeURIComponent(bad)}`, {
          method: "DELETE",
          headers: authHeader,
        });
        expect(rDel.status, `DELETE bad path ${bad}`).toBe(400);
      }

      // 5C. PUT -> manifest -> GET -> DELETE 全闭环
      const mdPath = "2026/12/2026-12-19.md";
      const mdContent = "---\ndate: 2026-12-19\nstage: finalized\n---\n\n今天写完了 Phase 1！\n";
      const expectedMdSha = crypto.createHash("sha256").update(mdContent, "utf8").digest("hex");

      const putMdRes = await fetch(`${base}/api/v1/sync/file?path=${encodeURIComponent(mdPath)}`, {
        method: "PUT",
        headers: authHeader,
        body: mdContent,
      });
      expect(putMdRes.status).toBe(200);
      const putMdJson = (await putMdRes.json()) as {
        ok: boolean;
        path: string;
        size: number;
        sha256: string;
        mtime_ms: number;
      };
      expect(putMdJson.ok).toBe(true);
      expect(putMdJson.path).toBe(mdPath);
      expect(putMdJson.sha256).toBe(expectedMdSha);

      const imgPath = "2026/12/assets/2026-12-19/照片_01.jpg";
      const imgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
      const putImgRes = await fetch(`${base}/api/v1/sync/file?path=${encodeURIComponent(imgPath)}`, {
        method: "PUT",
        headers: authHeader,
        body: imgBytes,
      });
      expect(putImgRes.status).toBe(200);

      // manifest
      const manifestRes = await fetch(`${base}/api/v1/sync/manifest`, { headers: authHeader });
      expect(manifestRes.status).toBe(200);
      const manifestJson = (await manifestRes.json()) as {
        ok: boolean;
        files: Array<{ path: string; size: number; sha256: string; mtime_ms: number }>;
      };
      expect(manifestJson.ok).toBe(true);
      expect(manifestJson.files.map((f) => f.path)).toEqual([mdPath, imgPath]);

      // GET
      const getImgRes = await fetch(`${base}/api/v1/sync/file?path=${encodeURIComponent(imgPath)}`, {
        headers: authHeader,
      });
      expect(getImgRes.status).toBe(200);
      expect(getImgRes.headers.get("content-type")).toBe("image/jpeg");
      const gotBuf = Buffer.from(await getImgRes.arrayBuffer());
      expect(gotBuf.equals(imgBytes)).toBe(true);

      // DELETE
      const del1Res = await fetch(`${base}/api/v1/sync/file?path=${encodeURIComponent(imgPath)}`, {
        method: "DELETE",
        headers: authHeader,
      });
      expect(del1Res.status).toBe(200);
      expect(await del1Res.json()).toEqual({ ok: true, deleted: true });

      const del2Res = await fetch(`${base}/api/v1/sync/file?path=${encodeURIComponent(imgPath)}`, {
        method: "DELETE",
        headers: authHeader,
      });
      expect(await del2Res.json()).toEqual({ ok: true, deleted: false });

      const getAfterDel = await fetch(`${base}/api/v1/sync/file?path=${encodeURIComponent(imgPath)}`, {
        headers: authHeader,
      });
      expect(getAfterDel.status).toBe(404);
    } finally {
      await runtime.stop();
    }
  });

  it("6. Phase 4 补丁：chat_media 持久化与鉴权读取 + bangumi/cover 严格 SSRF 白名单与磁盘缓存", async () => {
    const tempDir = makeTempDir("yukisai-p4-patch-");
    const cfg = createBaseConfig(tempDir);
    const runtime = new Wa2BotRuntime(cfg, {
      deliveryDelayScale: 0,
      visionClient: {
        async describeImage() {
          return "桌上的冰美式咖啡";
        },
      },
      routerClient: {
        async completeJson() {
          return JSON.stringify({
            target_emotion: "calm",
            need_scene_rag: false,
            search_keywords: [],
            topic_shifted: false,
            nightmare_relevance: 0,
            direct_nightmare_inquiry: false,
            need_web_search: false,
            web_query: "",
            is_goodnight_intent: false,
            reminder_action: { type: "none" },
            bangumi_action: { type: "none" },
          });
        },
      },
      agyMockResponder: async () => ({ ok: true, text: "冰美式不错呀。" }),
    });

    await runtime.start();
    try {
      const base = `http://127.0.0.1:${runtime.diaryWebServer!.getBoundPort()}`;
      const auth = {
        authorization: `Bearer ${cfg.web.auth_token}`,
        "content-type": "application/json",
      };

      // 6A. 发送图片消息 -> 落盘 chat_media + 返回 user_media_url + history 携带 media_url + 鉴权读取
      const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);
      const sendRes = await fetch(`${base}/api/v1/chat/send`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({
          image_base64: pngBytes.toString("base64"),
          image_mime: "image/png",
        }),
      });
      expect(sendRes.status).toBe(200);
      const sendJson = (await sendRes.json()) as {
        ok: boolean;
        user_media_url: string | null;
        media_url: string | null;
      };
      expect(sendJson.ok).toBe(true);
      expect(sendJson.user_media_url).toMatch(/^\/api\/v1\/chat\/media\/\d+_[a-f0-9]{10}\.png$/);
      expect(sendJson.media_url).toBe(sendJson.user_media_url);

      // 历史记录中携带 media_url
      const histRes = await fetch(`${base}/api/v1/chat/history?limit=5`, { headers: auth });
      const histJson = (await histRes.json()) as {
        items: Array<{ role: string; media_url: string | null }>;
      };
      const userTurn = histJson.items.find((it) => it.role === "user");
      expect(userTurn?.media_url).toBe(sendJson.user_media_url);

      // 未鉴权访问 chat/media -> 401
      const unauthMedia = await fetch(`${base}${sendJson.user_media_url}`);
      expect(unauthMedia.status).toBe(401);

      // 路径穿越 -> 400
      const badMedia = await fetch(`${base}/api/v1/chat/media/..%2Fsecret.png`, { headers: auth });
      expect(badMedia.status).toBe(400);

      // 合法鉴权读取 -> 200 且字节完全一致
      const okMedia = await fetch(`${base}${sendJson.user_media_url}`, { headers: auth });
      expect(okMedia.status).toBe(200);
      expect(okMedia.headers.get("content-type")).toBe("image/png");
      expect(Buffer.from(await okMedia.arrayBuffer()).equals(pngBytes)).toBe(true);

      // 6B. bangumi/cover 严格 SSRF 白名单拦截与未鉴权 401
      const unauthCover = await fetch(
        `${base}/api/v1/bangumi/cover?url=${encodeURIComponent("https://lain.bgm.tv/pic/cover/c/test.jpg")}`,
      );
      expect(unauthCover.status).toBe(401);

      const ssrfUrls = [
        "http://lain.bgm.tv/pic/cover/c/test.jpg",
        "https://127.0.0.1/secret.jpg",
        "https://169.254.169.254/latest/meta-data/",
        "https://lain.bgm.tv.evil.com/x.jpg",
        "https://evil.com/https://lain.bgm.tv/x.jpg",
        "https://lain.bgm.tv@evil.com/x.jpg",
        "file:///etc/passwd",
      ];
      for (const badUrl of ssrfUrls) {
        const r = await fetch(
          `${base}/api/v1/bangumi/cover?url=${encodeURIComponent(badUrl)}`,
          { headers: auth },
        );
        expect(r.status, `SSRF must reject ${badUrl}`).toBe(400);
      }

      // 预置缓存命中验证（零出站请求）
      const targetCoverUrl = "https://lain.bgm.tv/pic/cover/c/unit_test_cached.jpg";
      const cacheKey = crypto.createHash("sha256").update(targetCoverUrl, "utf8").digest("hex");
      const cacheDir = path.join(path.dirname(cfg.state_db_path), "bgm_cover_cache");
      fs.mkdirSync(cacheDir, { recursive: true });
      const fakeJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x11, 0x22]);
      fs.writeFileSync(path.join(cacheDir, `${cacheKey}.bin`), fakeJpg);
      fs.writeFileSync(path.join(cacheDir, `${cacheKey}.meta`), "image/jpeg", "utf8");

      const okCover = await fetch(
        `${base}/api/v1/bangumi/cover?url=${encodeURIComponent(targetCoverUrl)}`,
        { headers: auth },
      );
      expect(okCover.status).toBe(200);
      expect(okCover.headers.get("content-type")).toBe("image/jpeg");
      expect(Buffer.from(await okCover.arrayBuffer()).equals(fakeJpg)).toBe(true);
    } finally {
      await runtime.stop();
    }
  });
});
