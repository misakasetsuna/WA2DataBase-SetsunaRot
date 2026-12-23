import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { StateDb } from "../src/db/stateDb.js";
import { AgyClient } from "../src/llm/agyClient.js";
import { JointRouter } from "../src/pipeline/router.js";
import { BangumiService } from "../src/tools/bangumiService.js";
import { parseBeijingTimeExpr, ReminderService } from "../src/tools/reminderService.js";
import { LocalMockTransport } from "../src/transport/localMockTransport.js";
import { formatBeijingFull } from "../src/utils/time.js";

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

describe("Step 4J: 定时提醒默认北京时间智能化 + Bangumi 更新进度与分季连号修复", () => {
  it("1. parseBeijingTimeExpr 增强解析：25号早上9点、12月25日、YYYY-MM-DD、明天/今晚与跨月/跨年顺延", () => {
    // 当前北京时间：2026-12-16 19:50:00 (UTC 11:50:00)
    const nowMs = Date.parse("2026-12-16T11:50:00.000Z");

    const r1 = parseBeijingTimeExpr("25号早上9点", nowMs);
    expect(r1).not.toBeNull();
    expect(formatBeijingFull(Date.parse(r1!.triggerAtUtc))).toContain("2026-12-25");
    expect(formatBeijingFull(Date.parse(r1!.triggerAtUtc))).toContain("09:00");

    const r2 = parseBeijingTimeExpr("12月25日", nowMs);
    expect(r2).not.toBeNull();
    expect(formatBeijingFull(Date.parse(r2!.triggerAtUtc))).toContain("2026-12-25");
    expect(formatBeijingFull(Date.parse(r2!.triggerAtUtc))).toContain("09:00");

    const r3 = parseBeijingTimeExpr("12月25日晚上", nowMs);
    expect(r3).not.toBeNull();
    expect(formatBeijingFull(Date.parse(r3!.triggerAtUtc))).toContain("2026-12-25");
    expect(formatBeijingFull(Date.parse(r3!.triggerAtUtc))).toContain("20:00");

    const r4 = parseBeijingTimeExpr("2026-12-28", nowMs);
    expect(r4).not.toBeNull();
    expect(formatBeijingFull(Date.parse(r4!.triggerAtUtc))).toContain("2026-12-28");
    expect(formatBeijingFull(Date.parse(r4!.triggerAtUtc))).toContain("09:00");

    // 已经过去的日期自动顺延下月 / 次年
    const r5 = parseBeijingTimeExpr("10号早上9点", nowMs);
    expect(r5).not.toBeNull();
    expect(formatBeijingFull(Date.parse(r5!.triggerAtUtc))).toContain("2027-01-10");

    const r6 = parseBeijingTimeExpr("1月5日", nowMs);
    expect(r6).not.toBeNull();
    expect(formatBeijingFull(Date.parse(r6!.triggerAtUtc))).toContain("2027-01-05");

    // 明天 / 今晚 无小时兜底
    const r7 = parseBeijingTimeExpr("明天", nowMs);
    expect(r7).not.toBeNull();
    expect(formatBeijingFull(Date.parse(r7!.triggerAtUtc))).toContain("2026-12-17");
    expect(formatBeijingFull(Date.parse(r7!.triggerAtUtc))).toContain("09:00");

    const r8 = parseBeijingTimeExpr("今晚", nowMs);
    expect(r8).not.toBeNull();
    expect(formatBeijingFull(Date.parse(r8!.triggerAtUtc))).toContain("2026-12-16");
    expect(formatBeijingFull(Date.parse(r8!.triggerAtUtc))).toContain("20:00");
  });

  it("2. JointRouter 注入 current_beijing_time + ReminderService 不再反问“是不是北京时间”", async () => {
    const tempDir = makeTempDir("wa2-step4j-rem-");
    const stateDb = new StateDb(path.join(tempDir, "state.sqlite"));
    const transport = new LocalMockTransport();
    const agyClient = new AgyClient({
      mode: "mock",
      model: "gemini-4-neon-medium",
      emptyCwd: path.join(tempDir, "empty"),
      stateDb,
    });

    const nowMs = Date.parse("2026-12-16T11:50:00.000Z"); // 2026-12-16 19:50 CST
    let capturedUserPrompt = "";
    const router = new JointRouter({
      async completeJson(_sys, user) {
        capturedUserPrompt = user;
        return JSON.stringify({
          reminder_action: { type: "create", text: "买圣诞礼物", time_expr: "2026-12-23 09:00", ambiguous: false },
        });
      },
    });

    const routeRes = await router.route({
      scope: "owner_private",
      recentTurns: [],
      currentMessage: "圣诞节提前一两天提醒我买礼物",
      stickySlotTitles: [],
      nowMs,
    });
    expect(capturedUserPrompt).toContain("current_beijing_time");
    expect(capturedUserPrompt).toContain("2026-12-16");
    expect(routeRes.decision.reminder_action.time_expr).toBe("2026-12-23 09:00");

    const reminderSvc = new ReminderService({
      stateDb,
      ownerQq: "100000001",
      transport,
      agyClient,
      now: () => nowMs,
    });

    const ambig = reminderSvc.handleAction(
      "owner_private",
      { type: "create", text: "交报告", time_expr: "过几天吧", ambiguous: true },
      nowMs,
    );
    expect(ambig.ambiguous).toBe(true);
    expect(ambig.promptHint).not.toContain("（北京时间）");
    expect(ambig.promptHint).toContain("不要反问对方是不是北京时间");

    const created = reminderSvc.handleAction(
      "owner_private",
      { type: "create", text: "交报告", time_expr: "25号早上9点", ambiguous: false },
      nowMs,
    );
    expect(created.ambiguous).toBe(false);
    expect(created.createdId).toBeGreaterThan(0);
    expect(created.promptHint).toContain("想改随时说即可");

    stateDb.close();
  });

  it("3. Bangumi list_watching 展示已更新未看/已追平最新/分季编号，且单条失败静默降级", async () => {
    const tempDir = makeTempDir("wa2-step4j-bgm-list-");
    const stateDb = new StateDb(path.join(tempDir, "state.sqlite"));
    const nowMs = Date.parse("2026-12-16T11:50:00.000Z"); // 北京时间 2026-12-16

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      const jsonResp = (data: unknown, status = 200) =>
        new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

      if (url.endsWith("/v0/me")) return jsonResp({ username: "owner_bgm" });
      if (url.includes("/users/owner_bgm/collections")) {
        return jsonResp({
          data: [
            { subject_id: 5001, ep_status: 9, subject: { name_cn: "千岁同学 第2部分", eps: 11 } },
            { subject_id: 5002, ep_status: 10, subject: { name_cn: "葬送的芙莉莲", eps: 28 } },
            { subject_id: 5003, ep_status: 4, subject: { name_cn: "接口超时番", eps: 12 } },
          ],
        });
      }
      if (url.includes("/users/-/collections/5001/episodes")) {
        // Cour 2: sort 14..24, ep 1..11; 14..22 已看，23 已播(12-15)未看，24 未播(12-22)
        const eps = Array.from({ length: 11 }, (_, i) => ({
          episode: {
            id: 500100 + i,
            sort: 14 + i,
            ep: 1 + i,
            airdate: i < 9 ? "2026-11-01" : i === 9 ? "2026-12-15" : "2026-12-22",
          },
          type: i < 9 ? 2 : 0,
        }));
        return jsonResp({ data: eps });
      }
      if (url.includes("/users/-/collections/5002/episodes")) {
        // 1..10 全部已播且已看，11 未播
        const eps = Array.from({ length: 11 }, (_, i) => ({
          episode: {
            id: 500200 + i,
            sort: 1 + i,
            ep: 1 + i,
            airdate: i < 10 ? "2026-12-10" : "2026-12-20",
          },
          type: i < 10 ? 2 : 0,
        }));
        return jsonResp({ data: eps });
      }
      if (url.includes("/users/-/collections/5003/episodes")) {
        return jsonResp({ error: "timeout" }, 504);
      }
      return jsonResp({ error: "404" }, 404);
    };

    const bgm = new BangumiService({
      stateDb,
      accessToken: "tok",
      fetchImpl: mockFetch,
      now: () => nowMs,
    });

    const res = await bgm.handleAction("owner_private", { type: "list_watching" }, "我在看哪些番", nowMs);
    expect(res.handled).toBe(true);
    expect(res.promptHint).toContain("《千岁同学 第2部分》");
    expect(res.promptHint).toContain("已更新未看：第23话(12-15)");
    expect(res.promptHint).toContain("话数编号: 14–24");
    expect(res.promptHint).toContain("下一集待看: 第23话");
    expect(res.promptHint).toContain("《葬送的芙莉莲》");
    expect(res.promptHint).toContain("已追平最新(播至第10话)");
    // 单条失败静默降级，不影响其他条目
    expect(res.promptHint).toContain("《接口超时番》(4/12)");

    stateDb.close();
  });

  it("4. Bangumi mark_episode：分季连号 sort=14..24 传 episode_start=10 自动命中 sort=23，且缺集数自动标第一集未看", async () => {
    const tempDir = makeTempDir("wa2-step4j-bgm-cour2-");
    const stateDb = new StateDb(path.join(tempDir, "state.sqlite"));
    const putUrls: string[] = [];
    let allWatched = false;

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
          data: [{ subject_id: 5001, ep_status: 9, subject: { name_cn: "千岁同学 第2部分", eps: 11 } }],
        });
      }
      if (url.includes("/users/-/collections/5001/episodes")) {
        const eps = Array.from({ length: 11 }, (_, i) => ({
          episode: { id: 500100 + i, sort: 14 + i, ep: 1 + i, airdate: "2026-12-15" },
          type: allWatched || i < 9 ? 2 : 0, // i=9 -> sort=23, ep=10 是第一集未看
        }));
        return jsonResp({ data: eps });
      }
      if (method === "PUT" && url.includes("/collections/-/episodes/")) {
        putUrls.push(url);
        return jsonResp(null, 204);
      }
      return jsonResp({ error: "404" }, 404);
    };

    const bgm = new BangumiService({
      stateDb,
      accessToken: "tok",
      fetchImpl: mockFetch,
    });

    // (a) Cour 2 传入本季第 10 集 -> sort 没命中，自动按 ep=10 兜底命中 id=500109 (sort=23)
    const rSeason = await bgm.handleAction("owner_private", {
      type: "mark_episode",
      title: "千岁同学",
      episode_start: 10,
    });
    expect(rSeason.handled).toBe(true);
    expect(rSeason.promptHint).toContain("第 23 话（本季第 10 集）");
    expect(putUrls[0]).toContain("/collections/-/episodes/500109");

    // (b) 未指定集数（“帮我点一下”）-> 自动标记第一集未看正篇 (sort=23, id=500109)，绝不错标第 1 集
    const rAuto = await bgm.handleAction("owner_private", {
      type: "mark_episode",
      title: "千岁同学",
    });
    expect(rAuto.handled).toBe(true);
    expect(rAuto.promptHint).toContain("第 23 话");
    expect(putUrls[1]).toContain("/collections/-/episodes/500109");

    // (c) 若全部已看，提示对方且不发 PUT
    allWatched = true;
    const rDone = await bgm.handleAction("owner_private", {
      type: "mark_episode",
      title: "千岁同学",
    });
    expect(rDone.handled).toBe(true);
    expect(rDone.promptHint).toContain("已经全部标成看过了");
    expect(putUrls).toHaveLength(2);

    stateDb.close();
  });
});
