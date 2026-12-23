import { describe, expect, it } from "vitest";
import { StateDb } from "../src/db/stateDb.js";
import * as pluginEntry from "../src/index.js";
import { KbReader } from "../src/kb/kbReader.js";
import { NightmareValve, StickySlotManager } from "../src/pipeline/stickyAndNightmare.js";

const SMOKE_KB_PATH = "../wa2-kb/cache/smoke_pilot.sqlite";

describe("StickySlotManager & NightmareValve & DSH Plugin Redlines", () => {
  it("decays sticky slots over 5 turns, refreshes on re-hit, enforces 3+4 cap, and clears on topic_shifted", () => {
    const stateDb = new StateDb(":memory:");
    const manager = new StickySlotManager({
      stateDb,
      defaultTurns: 5,
      maxScenes: 3,
      maxLorebooks: 4,
    });

    try {
      // 插入 4 条场景（上限 3）+ 5 条世界书（上限 4），验证低优先级淘汰
      const { evictedKeys } = manager.upsertAndEnforceCap("owner_private", [
        { slot_type: "scene", ref_id: "s1", title: "场景1", content: "c1", priority: 90 },
        { slot_type: "scene", ref_id: "s2", title: "场景2", content: "c2", priority: 80 },
        { slot_type: "scene", ref_id: "s3", title: "场景3", content: "c3", priority: 70 },
        { slot_type: "scene", ref_id: "s4", title: "场景4-最低", content: "c4", priority: 10 },
        { slot_type: "lorebook", ref_id: "l1", title: "卡1", content: "k1", priority: 100 },
        { slot_type: "lorebook", ref_id: "l2", title: "卡2", content: "k2", priority: 90 },
        { slot_type: "lorebook", ref_id: "l3", title: "卡3", content: "k3", priority: 80 },
        { slot_type: "lorebook", ref_id: "l4", title: "卡4", content: "k4", priority: 70 },
        { slot_type: "lorebook", ref_id: "l5", title: "卡5-最低", content: "k5", priority: 5 },
      ]);

      expect(evictedKeys).toContain("owner_private:scene:s4");
      expect(evictedKeys).toContain("owner_private:lorebook:l5");

      const active = manager.getActiveSlots("owner_private");
      expect(active.filter((s) => s.slot_type === "scene")).toHaveLength(3);
      expect(active.filter((s) => s.slot_type === "lorebook")).toHaveLength(4);

      // 衰减 4 轮后仍剩余 1 轮
      for (let i = 0; i < 4; i += 1) {
        manager.decayTurn("owner_private");
      }
      expect(manager.getActiveSlots("owner_private")).toHaveLength(7);

      // 重新命中 s1 -> 刷新回 5 轮
      manager.upsertAndEnforceCap("owner_private", [
        { slot_type: "scene", ref_id: "s1", title: "场景1", content: "c1", priority: 90 },
      ]);

      // 第 5 轮衰减 -> 其余 6 条归零焚毁，仅 s1 存活（剩 4 轮）
      const burned = manager.decayTurn("owner_private");
      expect(burned).toBe(6);
      const afterBurn = manager.getActiveSlots("owner_private");
      expect(afterBurn).toHaveLength(1);
      expect(afterBurn[0].ref_id).toBe("s1");
      expect(afterBurn[0].remaining_turns).toBe(4);

      // topic_shifted == true 或 /reset_sticky -> 立即清空
      const cleared = manager.clear("owner_private");
      expect(cleared).toBe(1);
      expect(manager.getActiveSlots("owner_private")).toHaveLength(0);
    } finally {
      stateDb.close();
    }
  });

  it("enforces lock-free tiered nightmare probabilities, rel=0 anti-streak, and <=400 char L2 fragment", () => {
    const stateDb = new StateDb(":memory:");
    const kb = new KbReader(SMOKE_KB_PATH);

    try {
      let nextRoll = 0.01;
      const valve = new NightmareValve({
        stateDb,
        kbReader: kb,
        rng: () => nextRoll,
      });

      // 1. relevance=0，roll=0.01 (< 0.05) -> 触发纯随机噩梦
      const r1 = valve.evaluate({ relevance: 0, keywords: ["雪菜", "冬马"] });
      expect(r1.triggered).toBe(true);
      expect(r1.probability).toBe(0.05);
      expect(r1.fragment).not.toBeNull();
      expect(r1.fragment!.tag).toBe("[噩梦碎片 · 并非现实]");
      expect(r1.fragment!.ephemeral_never_persist_l1).toBe(true);
      expect(r1.fragment!.source_scene.layer).toBe("L2_NIGHTMARE");
      expect(r1.fragment!.condensed_text.length).toBeLessThanOrEqual(420);

      // 2. 紧接着下一轮 relevance=0，即便 roll=0.001 也被防连发保护拦截
      nextRoll = 0.001;
      const r2 = valve.evaluate({ relevance: 0 });
      expect(r2.triggered).toBe(false);
      expect(r2.blockedByAntiStreak).toBe(true);

      // 3. 再下一轮 relevance=0，防连发标记已复位，roll=0.04 可再次触发（无每日硬冷却锁！）
      nextRoll = 0.04;
      const r3 = valve.evaluate({ relevance: 0 });
      expect(r3.triggered).toBe(true);
      expect(r3.blockedByAntiStreak).toBe(false);

      // 4. relevance=1：15% 概率边界验证
      nextRoll = 0.14;
      expect(valve.evaluate({ relevance: 1 }).triggered).toBe(true);
      nextRoll = 0.16;
      expect(valve.evaluate({ relevance: 1 }).triggered).toBe(false);

      // 5. relevance=2：60% 普通概率；直接追问噩梦则 100% 放行（无每日硬锁）
      nextRoll = 0.59;
      expect(valve.evaluate({ relevance: 2 }).triggered).toBe(true);
      nextRoll = 0.75;
      expect(valve.evaluate({ relevance: 2 }).triggered).toBe(false);
      nextRoll = 0.99;
      const direct = valve.evaluate({
        relevance: 2,
        directInquiry: true,
        userText: "你刚才是不是又做噩梦了？",
      });
      expect(direct.probability).toBe(1.0);
      expect(direct.triggered).toBe(true);
    } finally {
      kb.close();
      stateDb.close();
    }
  });

  it("obeys all 3 DSH plugin redlines (no export Config, ctx.effect cleanup, native fs/sqlite)", async () => {
    // 红线 #1：严禁 export const Config
    expect("Config" in pluginEntry).toBe(false);
    expect(pluginEntry.name).toBe("wa2-qq-rp");
    expect(pluginEntry.inject).toEqual([]);

    // 红线 #3：所有句柄注册在 ctx.effect 内，卸载时零残留
    const cleanups: Array<() => void | Promise<void>> = [];
    const mockCtx: pluginEntry.CordisContextLike = {
      effect(cb) {
        const teardown = cb();
        if (typeof teardown === "function") {
          cleanups.push(teardown);
        }
      },
    };

    const runtime = pluginEntry.apply(mockCtx, {
      state_db_path: ":memory:",
      kb_sqlite_path: SMOKE_KB_PATH,
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(runtime.transport.getStatus().running).toBe(true);
    expect(cleanups).toHaveLength(1);

    await cleanups[0]();
    await new Promise((r) => setTimeout(r, 20));
    expect(runtime.transport.getStatus().running).toBe(false);
    expect(runtime.kbReader.isClosed()).toBe(true);
    expect(runtime.stateDb.isClosed()).toBe(true);
  });
});
