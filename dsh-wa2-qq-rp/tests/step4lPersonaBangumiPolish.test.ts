import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { StateDb } from "../src/db/stateDb.js";
import { buildDeltaPrompt, buildFullPrompt } from "../src/prompt/promptBuilder.js";
import {
  BangumiService,
  parseChoiceFromText,
  PENDING_BANGUMI_KV_KEY,
} from "../src/tools/bangumiService.js";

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

describe("Step 4L: 人设去讨好/去客服腔 + Bangumi 简称命中与在看优先修复", () => {
  it("1. matchInWatchingCandidates：有序子序列唯一命中“暗少”->《某暗部的少女共栖》，多部命中时不误选", () => {
    const tempDir = makeTempDir("wa2-step4l-subseq-");
    const stateDb = new StateDb(path.join(tempDir, "state.sqlite"));
    const bgm = new BangumiService({ stateDb, accessToken: "tok" });

    const watching = [
      { id: 101, name: "Toaru Anbu no Shoujo", name_cn: "某暗部的少女共栖", eps: 12 },
      { id: 102, name: "Chitose-kun", name_cn: "弹珠汽水瓶里的千岁同学", eps: 11 },
    ];

    const hit1 = bgm.matchInWatchingCandidates("暗少", watching);
    expect(hit1?.id).toBe(101);

    const hit2 = bgm.matchInWatchingCandidates("千岁", watching);
    expect(hit2?.id).toBe(102);

    // 若两部同时命中有序子序列（如“的”+“少”），绝不误选
    const watchingAmbig = [
      { id: 201, name: "", name_cn: "某暗部的少女共栖" },
      { id: 202, name: "", name_cn: "暗黑世界的少年物语" },
    ];
    expect(bgm.matchInWatchingCandidates("暗少", watchingAmbig)).toBeNull();

    stateDb.close();
  });

  it("2. searchAndDisambiguate 交叉比对在看列表：全局搜出 3 条但仅 1 条在看时自动命中不反问", async () => {
    const tempDir = makeTempDir("wa2-step4l-cross-");
    const stateDb = new StateDb(path.join(tempDir, "state.sqlite"));
    const putUrls: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const jsonResp = (data: unknown, status = 200) =>
        new Response(status === 204 ? null : JSON.stringify(data), {
          status,
          headers: { "content-type": "application/json" },
        });

      if (url.endsWith("/v0/me")) return jsonResp({ username: "owner_bgm" });
      if (url.includes("/users/owner_bgm/collections")) {
        // 用户在看列表里有 9002（名称完全不含简称“黑猫”，但搜索能搜到它和另外两部冷门老番）
        return jsonResp({
          data: [{ subject_id: 9002, ep_status: 2, subject: { name_cn: "夜色中的神秘访客", eps: 12 } }],
        });
      }
      if (method === "POST" && url.endsWith("/v0/search/subjects")) {
        return jsonResp({
          data: [
            { id: 9001, name_cn: "黑猫警长 1989", date: "1989-01-01", eps: 5 },
            { id: 9002, name_cn: "夜色中的神秘访客", date: "2026-10-01", eps: 12 },
            { id: 9003, name_cn: "黑猫奇闻录 1990", date: "1990-05-01", eps: 12 },
          ],
        });
      }
      if (url.includes("/users/-/collections/9002/episodes")) {
        return jsonResp({
          data: [
            { episode: { id: 900201, sort: 1, ep: 1 }, type: 2 },
            { episode: { id: 900202, sort: 2, ep: 2 }, type: 2 },
            { episode: { id: 900203, sort: 3, ep: 3 }, type: 0 },
          ],
        });
      }
      if (method === "PUT" && url.includes("/collections/-/episodes/")) {
        putUrls.push(url);
        return jsonResp(null, 204);
      }
      return jsonResp({ error: "404" }, 404);
    };

    const bgm = new BangumiService({ stateDb, accessToken: "tok", fetchImpl: mockFetch });
    const res = await bgm.handleAction("owner_private", {
      type: "mark_episode",
      title: "黑猫",
      episode_start: 3,
    });
    expect(res.handled).toBe(true);
    expect(res.promptHint).toContain("夜色中的神秘访客");
    expect(res.promptHint).not.toContain("搜到多个相近条目");
    expect(res.promptHint).not.toContain("防误标确认");
    expect(putUrls).toHaveLength(1);
    expect(putUrls[0]).toContain("/collections/-/episodes/900203");

    stateDb.close();
  });

  it("3. parseChoiceFromText 与自然确认表达：回复“当然是我的在看列表里面的啊”自动选定在看条目", async () => {
    expect(parseChoiceFromText("第一个吧")).toBe(1);
    expect(parseChoiceFromText("就第一个")).toBe(1);
    expect(parseChoiceFromText("肯定是第2个")).toBe(2);

    const tempDir = makeTempDir("wa2-step4l-confirm-");
    const stateDb = new StateDb(path.join(tempDir, "state.sqlite"));
    const nowMs = Date.parse("2026-12-19T06:00:00.000Z");

    // 预置待确认候选（其中 7002 在用户在看列表里）
    stateDb.setKv(
      PENDING_BANGUMI_KV_KEY,
      JSON.stringify({
        action: { type: "mark_episode", title: "测试番", episode_start: 5 },
        candidates: [
          { id: 7001, name: "Old 1990", name_cn: "冷门老番 1990" },
          { id: 7002, name: "Watching 2026", name_cn: "正在追的新番" },
        ],
        expiresAtMs: nowMs + 600_000,
      }),
    );

    const putUrls: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const jsonResp = (data: unknown, status = 200) =>
        new Response(status === 204 ? null : JSON.stringify(data), {
          status,
          headers: { "content-type": "application/json" },
        });

      if (url.endsWith("/v0/me")) return jsonResp({ username: "owner_bgm" });
      if (url.includes("/users/owner_bgm/collections")) {
        return jsonResp({
          data: [{ subject_id: 7002, ep_status: 4, subject: { name_cn: "正在追的新番", eps: 12 } }],
        });
      }
      if (url.includes("/users/-/collections/7002/episodes")) {
        return jsonResp({
          data: [{ episode: { id: 700205, sort: 5, ep: 5 }, type: 0 }],
        });
      }
      if (method === "PUT" && url.includes("/collections/-/episodes/")) {
        putUrls.push(url);
        return jsonResp(null, 204);
      }
      return jsonResp({ error: "404" }, 404);
    };

    const bgm = new BangumiService({ stateDb, accessToken: "tok", fetchImpl: mockFetch, now: () => nowMs });
    const res = await bgm.handleAction(
      "owner_private",
      { type: "none" },
      "当然是我的在看列表里面的啊",
      nowMs + 5000,
    );
    expect(res.handled).toBe(true);
    expect(res.promptHint).toContain("正在追的新番");
    expect(putUrls).toHaveLength(1);
    expect(putUrls[0]).toContain("/collections/-/episodes/700205");
    expect(stateDb.getKv(PENDING_BANGUMI_KV_KEY)).toBe("");

    stateDb.close();
  });

  it("4. 总话数修正：subject.eps 滞后为 11 但实际正篇 12 集时，展示 12 集", async () => {
    const tempDir = makeTempDir("wa2-step4l-eps-");
    const stateDb = new StateDb(path.join(tempDir, "state.sqlite"));
    const nowMs = Date.parse("2026-12-19T06:00:00.000Z");

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      const jsonResp = (data: unknown) =>
        new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });
      if (url.endsWith("/v0/me")) return jsonResp({ username: "owner_bgm" });
      if (url.includes("/users/owner_bgm/collections")) {
        return jsonResp({
          data: [{ subject_id: 8001, ep_status: 10, subject: { name_cn: "某暗部的少女共栖", eps: 11 } }],
        });
      }
      if (url.includes("/users/-/collections/8001/episodes")) {
        const eps = Array.from({ length: 12 }, (_, i) => ({
          episode: { id: 800100 + i, sort: i + 1, ep: i + 1, airdate: "2026-12-10" },
          type: i < 10 ? 2 : 0,
        }));
        return jsonResp({ data: eps });
      }
      return jsonResp({ data: [] });
    };

    const bgm = new BangumiService({ stateDb, accessToken: "tok", fetchImpl: mockFetch, now: () => nowMs });
    const res = await bgm.handleAction("owner_private", { type: "list_watching" }, "查在看", nowMs);
    expect(res.promptHint).toContain("已看 10/12 集");
    expect(res.promptHint).not.toContain("10/11");

    stateDb.close();
  });

  it("5. buildFullPrompt & buildDeltaPrompt 含去讨好/克制追问护栏且无系统术语", () => {
    const nowMs = Date.parse("2026-12-19T06:00:00.000Z");
    const full = buildFullPrompt({
      scope: "owner_private",
      nowMs,
      currentUserMessage: "中午才刚起",
      targetEmotion: "日常",
      canonAnchors: [],
      profileFacts: [],
      memoryCards: [],
      lorebookEntries: [],
      scenes: [],
      stickySlots: [],
      styleLines: [],
      recentTurns: [],
      bangumiHint: "已将《某暗部的少女共栖》第 10 话标为看过。用日常口吻简短说一声即可，不必刻意追问。",
    });
    expect(full.prompt).toContain("平等真实、拒绝讨好");
    expect(full.prompt).toContain("语气自然克制，不刻意讨好，无需每轮结尾都追问");
    expect(full.prompt).not.toContain("向对方报喜并顺便聊聊观感");

    const delta = buildDeltaPrompt({
      scope: "owner_private",
      nowMs,
      currentUserMessage: "暗少第10集看完了",
      targetEmotion: "日常",
      newLorebookEntries: [],
      newScenes: [],
      bangumiHint: "已将《某暗部的少女共栖》第 10 话标为看过。用日常口吻简短说一声即可，不必刻意追问。",
    });
    expect(delta.prompt).toContain("语气自然克制，不刻意讨好，无需每轮结尾都追问");
    expect(delta.prompt).toContain("某暗部的少女共栖");
  });
});
