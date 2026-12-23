import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/config.js";
import { StateDb } from "../src/db/stateDb.js";
import { AgyClient } from "../src/llm/agyClient.js";
import { validateRouterDecision } from "../src/pipeline/router.js";
import { StickySlotManager } from "../src/pipeline/stickyAndNightmare.js";
import { buildDeltaPrompt, buildFullPrompt } from "../src/prompt/promptBuilder.js";
import { Wa2BotRuntime } from "../src/runtime.js";
import {
  BANGUMI_USER_AGENT,
  BangumiService,
  PENDING_BANGUMI_KV_KEY,
} from "../src/tools/bangumiService.js";
import { LocalMockTransport } from "../src/transport/localMockTransport.js";
import type { PluginConfig } from "../src/types.js";
import { DiaryWebServer } from "../src/web/diaryServer.js";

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

describe("Step 4H: 控制台 90 天免登防重启 + Owner 私聊 Bangumi 官方 API 追番管理", () => {
  it("1. 控制台 90 天免登：重启重建 DiaryWebServer 实例后旧 Cookie 依然有效，超过 90 天失效", async () => {
    const tempDir = makeTempDir("wa2-step4h-cookie-");
    const stateDb = new StateDb(path.join(tempDir, "state.sqlite"));
    const transport = new LocalMockTransport();
    await transport.start();
    const agyClient = new AgyClient({
      mode: "mock",
      model: "gemini-4-neon-medium",
      emptyCwd: path.join(tempDir, "empty"),
      stateDb,
    });
    const stickyManager = new StickySlotManager({ stateDb });

    let currentMs = Date.parse("2026-12-16T06:00:00.000Z");
    const createServer = () =>
      new DiaryWebServer({
        host: "127.0.0.1",
        port: 0,
        authToken: "fixed-auth-token-for-restart",
        loginPassword: "fixed-login-password",
        backupLatestPath: path.join(tempDir, "none.tar.gz"),
        stateDb,
        transport,
        agyClient,
        stickyManager,
        now: () => currentMs,
      });

    const srv1 = createServer();
    await srv1.start();
    let cookiePair = "";
    try {
      const base1 = `http://127.0.0.1:${srv1.getBoundPort()}`;
      // 验证首页表单具备密码管理器友好字段
      const html = await (await fetch(`${base1}/`)).text();
      expect(html).toContain('<form id="loginForm"');
      expect(html).toContain('name="password"');
      expect(html).toContain('autocomplete="current-password"');

      const loginRes = await fetch(`${base1}/api/v1/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "fixed-login-password" }),
      });
      expect(loginRes.status).toBe(200);
      const setCookie = loginRes.headers.get("set-cookie") ?? "";
      expect(setCookie).toContain("Max-Age=7776000");
      expect(setCookie).toContain("HttpOnly");
      expect(setCookie).toContain("SameSite=Strict");
      cookiePair = setCookie.split(";")[0];
    } finally {
      await srv1.stop();
    }

    // 模拟 systemctl restart wa2-dsh-bot：全新 DiaryWebServer 实例
    const srv2 = createServer();
    await srv2.start();
    try {
      const base2 = `http://127.0.0.1:${srv2.getBoundPort()}`;
      // 第 89 天仍免登有效
      currentMs += 89 * 24 * 60 * 60 * 1000;
      const okRes = await fetch(`${base2}/api/v1/health`, {
        headers: { cookie: cookiePair },
      });
      expect(okRes.status).toBe(200);

      // 超过 90 天后失效返回 401
      currentMs += 2 * 24 * 60 * 60 * 1000;
      const expiredRes = await fetch(`${base2}/api/v1/health`, {
        headers: { cookie: cookiePair },
      });
      expect(expiredRes.status).toBe(401);
    } finally {
      await srv2.stop();
      await transport.stop();
      stateDb.close();
    }
  });

  it("2. Bangumi 6 项核心能力 + 防误标反问确认 + 群聊物理拦截 + 无 Token 降级 + 设置接口密钥零暴露", async () => {
    const tempDir = makeTempDir("wa2-step4h-bgm-");
    const stateDb = new StateDb(path.join(tempDir, "state.sqlite"));

    const calls: Array<{ method: string; url: string; body?: unknown; headers: Record<string, string> }> = [];
    let meCalls = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body, headers });

      expect(headers["User-Agent"]).toBe(BANGUMI_USER_AGENT);
      expect(headers["Authorization"]).toBe("Bearer mock-bgm-token-xyz");

      const jsonResp = (data: unknown, status = 200) =>
        new Response(status === 204 ? null : JSON.stringify(data), {
          status,
          headers: { "content-type": "application/json" },
        });

      if (method === "GET" && url.endsWith("/v0/me")) {
        meCalls += 1;
        return jsonResp({ username: "test_owner_bgm", id: 100001 });
      }
      if (method === "GET" && url.includes("/users/test_owner_bgm/collections")) {
        return jsonResp({
          data: [
            {
              subject_id: 1001,
              ep_status: 3,
              subject: { name: "Bocchi the Rock!", name_cn: "孤独摇滚！", eps: 12, date: "2022-10-08" },
            },
          ],
        });
      }
      if (method === "POST" && url.endsWith("/v0/search/subjects")) {
        const kw = String((body as { keyword?: string })?.keyword ?? "");
        if (kw === "白色相簿") {
          // 模糊多候选且首条非唯一精确命中（测试首条带后缀，模拟季/剧场版区分不清）
          return jsonResp({
            data: [
              { id: 2001, name: "WHITE ALBUM", name_cn: "白色相簿 第1季", date: "2009-01-03", eps: 13, rating: { score: 7.5 }, summary: "初代白学。" },
              { id: 2002, name: "WHITE ALBUM 2", name_cn: "白色相簿2", date: "2013-10-05", eps: 13, rating: { score: 8.6 }, summary: "雪菜与和纱的故事。" },
            ],
          });
        }
        return jsonResp({
          data: [
            { id: 3001, name: "Sousou no Frieren", name_cn: "葬送的芙莉莲", date: "2023-09-29", eps: 28, rating: { score: 8.9 }, summary: "勇者一行人之后的旅途。" },
          ],
        });
      }
      if (method === "GET" && url.includes("/v0/episodes?subject_id=1001")) {
        return jsonResp({
          data: [
            { id: 100104, sort: 4, ep: 4 },
            { id: 100105, sort: 5, ep: 5 },
            { id: 100106, sort: 6, ep: 6 },
          ],
        });
      }
      if (method === "GET" && url.includes("/v0/episodes?subject_id=2002")) {
        return jsonResp({
          data: [
            { id: 200201, sort: 1, ep: 1 },
            { id: 200202, sort: 2, ep: 2 },
          ],
        });
      }
      if (
        (method === "PUT" && url.includes("/collections/-/episodes/")) ||
        (method === "PATCH" && url.includes("/episodes")) ||
        (method === "POST" && url.includes("/users/-/collections/"))
      ) {
        return jsonResp(null, 204);
      }
      return jsonResp({ error: "not mocked" }, 404);
    };

    let nowMs = Date.parse("2026-12-16T08:00:00.000Z");
    const bgm = new BangumiService({
      stateDb,
      accessToken: "mock-bgm-token-xyz",
      fetchImpl: mockFetch,
      now: () => nowMs,
    });

    try {
      // (a) 群聊物理拦截：路由层 + 服务层双重阻断，0 次 HTTP 请求
      const groupDecision = validateRouterDecision(
        {
          bangumi_action: { type: "mark_episode", title: "孤独摇滚", episode_start: 4 },
        },
        "group_rp",
      );
      expect(groupDecision.bangumi_action.type).toBe("none");
      const groupOutcome = await bgm.handleAction("group_rp", {
        type: "mark_episode",
        title: "孤独摇滚",
        episode_start: 4,
      });
      expect(groupOutcome.handled).toBe(false);
      expect(calls).toHaveLength(0);

      // (b) 单集标记（优先命中在看列表《孤独摇滚！》，直接 PUT 单集）
      const singleRes = await bgm.handleAction("owner_private", {
        type: "mark_episode",
        title: "孤独摇滚",
        episode_start: 4,
      });
      expect(singleRes.handled).toBe(true);
      expect(singleRes.promptHint).toContain("孤独摇滚！");
      expect(singleRes.promptHint).toContain("第 4 集");
      expect(calls.some((c) => c.method === "PUT" && c.url.endsWith("/collections/-/episodes/100104"))).toBe(true);

      // (c) 批量集数标记（5-6 集 -> PATCH）
      const batchRes = await bgm.handleAction("owner_private", {
        type: "mark_episode",
        title: "孤独摇滚",
        episode_start: 5,
        episode_end: 6,
      });
      expect(batchRes.handled).toBe(true);
      expect(batchRes.promptHint).toContain("5–6");
      const patchCall = calls.find((c) => c.method === "PATCH" && c.url.endsWith("/collections/1001/episodes"));
      expect(patchCall?.body).toEqual({ episode_id: [100105, 100106], type: 2 });

      // (d) 收藏状态 + 打分 + 短评
      const colRes = await bgm.handleAction("owner_private", {
        type: "update_collection",
        title: "葬送的芙莉莲",
        collection_status: "collect",
        rate: 9,
        comment: "后劲好大，配乐绝了",
      });
      expect(colRes.handled).toBe(true);
      expect(colRes.promptHint).toContain("看过");
      expect(colRes.promptHint).toContain("评分 9/10");
      const colCall = calls.find((c) => c.method === "POST" && c.url.endsWith("/users/-/collections/3001"));
      expect(colCall?.body).toEqual({ type: 2, rate: 9, comment: "后劲好大，配乐绝了" });

      // (e) 查在看进度 + 验证 /v0/me 用户名已缓存（只调过 1 次）
      const progRes = await bgm.handleAction("owner_private", {
        type: "get_progress",
        title: "孤独摇滚",
      });
      expect(progRes.handled).toBe(true);
      expect(progRes.promptHint).toContain("3/12");
      expect(meCalls).toBe(1);

      // (f) 查作品详情
      const searchRes = await bgm.handleAction("owner_private", {
        type: "search_subject",
        title: "葬送的芙莉莲",
      });
      expect(searchRes.handled).toBe(true);
      expect(searchRes.promptHint).toContain("评分 8.9");
      expect(searchRes.promptHint).toContain("共 28 话");

      // (g) 模糊番名触发防误标反问（0 写操作，存入 kv_state），下轮选 2 继续执行
      const writesBefore = calls.filter((c) => c.method === "PUT" || c.method === "PATCH" || (c.method === "POST" && c.url.includes("/collections/"))).length;
      const ambigRes = await bgm.handleAction("owner_private", {
        type: "mark_episode",
        title: "白色相簿",
        episode_start: 1,
      });
      expect(ambigRes.handled).toBe(true);
      expect(ambigRes.promptHint).toContain("搜到多个相近条目");
      expect(ambigRes.promptHint).not.toContain("防误标确认");
      expect(ambigRes.promptHint).toContain("1. 《白色相簿 第1季");
      expect(ambigRes.promptHint).toContain("2. 《白色相簿2");
      const writesAfterAmbig = calls.filter((c) => c.method === "PUT" || c.method === "PATCH" || (c.method === "POST" && c.url.includes("/collections/"))).length;
      expect(writesAfterAmbig).toBe(writesBefore); // 0 写操作！
      expect(stateDb.getKv(PENDING_BANGUMI_KV_KEY)).toContain("2002");

      // 下轮用户回复「选2」确认 -> 自动取出《白色相簿2》先设为在看再标第 1 集
      nowMs += 30_000;
      const confirmRes = await bgm.handleAction("owner_private", { type: "none", confirm_choice: 2 }, "选2", nowMs);
      expect(confirmRes.handled).toBe(true);
      expect(confirmRes.promptHint).toContain("白色相簿2");
      expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/users/-/collections/2002"))).toBe(true);
      expect(calls.some((c) => c.method === "PUT" && c.url.endsWith("/collections/-/episodes/200201"))).toBe(true);
      expect(stateDb.getKv(PENDING_BANGUMI_KV_KEY)).toBe("");

      // (h) 无 Token 优雅降级
      const noTokenBgm = new BangumiService({
        stateDb,
        accessToken: "",
        accessTokenEnv: "NON_EXISTENT_BGM_TOKEN_ENV_FOR_TEST",
        fetchImpl: mockFetch,
      });
      const degRes = await noTokenBgm.handleAction("owner_private", { type: "list_watching" });
      expect(degRes.handled).toBe(true);
      expect(degRes.promptHint).toContain("BANGUMI_ACCESS_TOKEN");

      // (i) /api/v1/settings 绝不暴露或篡改 bangumi.access_token，仅允许 owner_tools.bangumi_enabled
      const cfgPath = path.join(tempDir, "config.yaml");
      fs.writeFileSync(cfgPath, "owner_qq: '100000001'\nbangumi:\n  access_token: 'top-secret-bgm'\n", "utf8");
      const cfg: PluginConfig = structuredClone(DEFAULT_CONFIG);
      cfg.kb_sqlite_path = "../wa2-kb/cache/smoke_pilot.sqlite";
      cfg.state_db_path = path.join(tempDir, "rt_state.sqlite");
      cfg.diary.dir = path.join(tempDir, "diaries");
      cfg.stickers.dir = path.join(tempDir, "stickers");
      cfg.bangumi.access_token = "top-secret-bgm";
      const rt = new Wa2BotRuntime(
        { ...(cfg as unknown as Record<string, unknown>), configPath: cfgPath },
      );
      const safe = rt.getSafeSettings();
      expect(JSON.stringify(safe)).not.toContain("top-secret-bgm");
      expect(safe).not.toHaveProperty("bangumi");
      expect((safe.owner_tools as Record<string, unknown>).bangumi_enabled).toBe(true);

      const upd = rt.updateSafeSettings({
        owner_tools: { bangumi_enabled: false },
        bangumi: { access_token: "hacked" },
      });
      expect(upd.ignoredKeys).toContain("bangumi");
      expect((upd.settings.owner_tools as Record<string, unknown>).bangumi_enabled).toBe(false);
      expect(rt.config.bangumi.access_token).toBe("top-secret-bgm");
      expect(fs.readFileSync(cfgPath, "utf8")).toContain("top-secret-bgm");
      rt.stateDb.close();
    } finally {
      stateDb.close();
    }
  });

  it("3. buildDeltaPrompt 正确携带 bangumiHint（确保 --resume 连续会话可见）", () => {
    const delta = buildDeltaPrompt({
      scope: "owner_private",
      nowMs: Date.parse("2026-12-16T09:00:00.000Z"),
      lastMessageMs: Date.parse("2026-12-16T08:55:00.000Z"),
      currentUserMessage: "帮我标一下孤独摇滚第4集",
      targetEmotion: "日常",
      newLorebookEntries: [],
      newScenes: [],
      bangumiHint: "已成功在 Bangumi 将《孤独摇滚！》第 4 集标记为「看过」。",
    });
    expect(delta.prompt).toContain("[Bangumi 追番系统状态]");
    expect(delta.prompt).toContain("孤独摇滚！");
  });

  it("4. 动态私聊能力清单：owner_private 同时注入 Full/Delta Prompt，group_rp 绝对不包含", () => {
    const tempDir = makeTempDir("wa2-step4h-caps-");
    const baseCfg: PluginConfig = structuredClone(DEFAULT_CONFIG);
    baseCfg.kb_sqlite_path = "../wa2-kb/cache/smoke_pilot.sqlite";
    baseCfg.state_db_path = path.join(tempDir, "state1.sqlite");
    baseCfg.diary.dir = path.join(tempDir, "diaries");
    baseCfg.stickers.dir = path.join(tempDir, "stickers");
    baseCfg.bangumi.access_token = "bound-token-123";

    const rtBound = new Wa2BotRuntime(baseCfg);
    const boundLine = rtBound.buildOwnerCapabilitiesLine();
    expect(boundLine).toContain("当前可用私聊能力：");
    expect(boundLine).toContain("识图");
    expect(boundLine).toContain("读网页");
    expect(boundLine).toContain("定时提醒");
    expect(boundLine).toContain("Bangumi 追番管理（已绑定账号）");
    rtBound.stateDb.close();

    const unboundCfg: PluginConfig = structuredClone(baseCfg);
    unboundCfg.state_db_path = path.join(tempDir, "state2.sqlite");
    unboundCfg.bangumi.access_token = "";
    unboundCfg.bangumi.access_token_env = "NON_EXISTENT_BGM_TOKEN_FOR_CAP_TEST";
    const rtUnbound = new Wa2BotRuntime(unboundCfg);
    expect(rtUnbound.buildOwnerCapabilitiesLine()).toContain("Bangumi 追番管理（未绑定令牌）");
    rtUnbound.stateDb.close();

    const nowMs = Date.parse("2026-12-16T09:00:00.000Z");
    const privFull = buildFullPrompt({
      scope: "owner_private",
      nowMs,
      currentUserMessage: "Bangumi 绑定了吗？",
      targetEmotion: "日常",
      canonAnchors: [],
      profileFacts: [],
      memoryCards: [],
      lorebookEntries: [],
      scenes: [],
      stickySlots: [],
      styleLines: [],
      recentTurns: [],
      ownerCapabilities: boundLine,
    });
    expect(privFull.prompt).toContain("当前可用私聊能力：");
    expect(privFull.prompt).toContain("Bangumi 追番管理（已绑定账号）");

    const privDelta = buildDeltaPrompt({
      scope: "owner_private",
      nowMs,
      currentUserMessage: "Bangumi 连上了吗？",
      targetEmotion: "日常",
      newLorebookEntries: [],
      newScenes: [],
      ownerCapabilities: boundLine,
    });
    expect(privDelta.prompt).toContain("当前可用私聊能力：");
    expect(privDelta.prompt).toContain("Bangumi 追番管理（已绑定账号）");

    // group_rp 即使误传 ownerCapabilities 也绝对禁止注入
    const grpFull = buildFullPrompt({
      scope: "group_rp",
      nowMs,
      currentUserMessage: "群友问号",
      targetEmotion: "日常",
      canonAnchors: [],
      profileFacts: [],
      memoryCards: [],
      lorebookEntries: [],
      scenes: [],
      stickySlots: [],
      styleLines: [],
      recentTurns: [],
      ownerCapabilities: boundLine,
    });
    expect(grpFull.prompt).not.toContain("当前可用私聊能力");
    expect(grpFull.prompt).not.toContain("Bangumi");

    const grpDelta = buildDeltaPrompt({
      scope: "group_rp",
      nowMs,
      currentUserMessage: "群友问号",
      targetEmotion: "日常",
      newLorebookEntries: [],
      newScenes: [],
      ownerCapabilities: boundLine,
    });
    expect(grpDelta.prompt).not.toContain("当前可用私聊能力");
    expect(grpDelta.prompt).not.toContain("Bangumi");
  });
});
