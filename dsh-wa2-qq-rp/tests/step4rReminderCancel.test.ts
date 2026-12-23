import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { StateDb } from "../src/db/stateDb.js";
import { AgyClient } from "../src/llm/agyClient.js";
import { ROUTER_SYSTEM_PROMPT } from "../src/pipeline/router.js";
import { ReminderService } from "../src/tools/reminderService.js";
import { LocalMockTransport } from "../src/transport/localMockTransport.js";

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

describe("Step 4R: 修复雪菜自然取消/删除定时提醒（路由器规则 + 4 级智能匹配）", () => {
  it("1. ROUTER_SYSTEM_PROMPT 包含 cancel 触发规则与 ALL / 短关键词指引", () => {
    expect(ROUTER_SYSTEM_PROMPT).toContain("取消/删除提醒");
    expect(ROUTER_SYSTEM_PROMPT).toContain('type="cancel"');
    expect(ROUTER_SYSTEM_PROMPT).toContain('"ALL"');
  });

  it("2. ReminderService cancel 4 级智能匹配：双向包含、编号 #2、模糊打分、唯一兜底、ALL 批量取消与多条歧义清单", () => {
    const tempDir = makeTempDir("wa2-step4r-cancel-");
    const stateDb = new StateDb(path.join(tempDir, "state.sqlite"));
    const transport = new LocalMockTransport();
    const agyClient = new AgyClient({
      mode: "mock",
      model: "gemini-4-neon-medium",
      emptyCwd: path.join(tempDir, "empty"),
      stateDb,
    });
    const nowMs = Date.parse("2026-12-23T06:00:00.000Z"); // 2026-12-23 14:00 CST

    const svc = new ReminderService({
      stateDb,
      ownerQq: "100000001",
      transport,
      agyClient,
      now: () => nowMs,
    });

    try {
      // 空列表提示
      const emptyRes = svc.handleAction("owner_private", { type: "cancel", text: "选课" }, nowMs);
      expect(emptyRes.promptHint).toContain("没有任何待触发的提醒");

      // 插入 3 条待触发提醒
      const id1 = stateDb.insertReminder({
        trigger_at_utc: "2026-12-25T01:00:00.000Z", // 12-25 09:00 CST
        content: "选课",
        status: "pending",
      });
      const id2 = stateDb.insertReminder({
        trigger_at_utc: "2026-12-26T02:00:00.000Z", // 12-26 10:00 CST
        content: "取快递",
        status: "pending",
      });
      const id3 = stateDb.insertReminder({
        trigger_at_utc: "2026-12-27T12:00:00.000Z", // 12-27 20:00 CST
        content: "交实验报告",
        status: "pending",
      });

      // (a) 第 2 顺位双向包含：kw="25号选课提醒" -> 剥离虚词后包含库里 "选课"，命中 id1
      const r1 = svc.handleAction("owner_private", { type: "cancel", text: "25号选课提醒" }, nowMs);
      expect(r1.promptHint).toContain(`#${id1}`);
      expect(r1.promptHint).toContain("选课");
      expect(stateDb.listReminders("pending").map((r) => r.reminder_id)).toEqual([id2, id3]);

      // (b) 多条歧义无法唯一匹配 -> promptHint 列出当前全部待触发提醒清单供确认
      const ambig = svc.handleAction("owner_private", { type: "cancel", text: "随便一个无关词" }, nowMs);
      expect(ambig.promptHint).toContain(`#${id2}`);
      expect(ambig.promptHint).toContain("取快递");
      expect(ambig.promptHint).toContain(`#${id3}`);
      expect(ambig.promptHint).toContain("交实验报告");
      expect(stateDb.listReminders("pending")).toHaveLength(2);

      // (c) 第 1 顺位编号精确命中：kw="#2" -> 命中 id2
      const r2 = svc.handleAction("owner_private", { type: "cancel", text: `#${id2}` }, nowMs);
      expect(r2.promptHint).toContain(`#${id2}`);
      expect(r2.promptHint).toContain("取快递");
      expect(stateDb.listReminders("pending").map((r) => r.reminder_id)).toEqual([id3]);

      // (d) 第 4 顺位唯一待触发兜底：仅剩 id3 时口语化描述直接命中
      const r3 = svc.handleAction("owner_private", { type: "cancel", text: "不用再提醒那个事了" }, nowMs);
      expect(r3.promptHint).toContain(`#${id3}`);
      expect(r3.promptHint).toContain("交实验报告");
      expect(stateDb.listReminders("pending")).toHaveLength(0);

      // (e) ALL / 全部 批量取消
      stateDb.insertReminder({
        trigger_at_utc: "2026-12-28T01:00:00.000Z",
        content: "买牛奶",
        status: "pending",
      });
      stateDb.insertReminder({
        trigger_at_utc: "2026-12-29T01:00:00.000Z",
        content: "还图书",
        status: "pending",
      });
      const rAll = svc.handleAction("owner_private", { type: "cancel", text: "ALL" }, nowMs);
      expect(rAll.promptHint).toContain("已取消全部 2 条");
      expect(stateDb.listReminders("pending")).toHaveLength(0);
    } finally {
      stateDb.close();
    }
  });
});
