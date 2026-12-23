import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "../src/config.js";
import { StateDb } from "../src/db/stateDb.js";
import { MessageGateway, type CommandEvent, type QaMessageEvent } from "../src/gateway/gateway.js";
import { MediaProcessor } from "../src/gateway/mediaProcessor.js";
import type { IncomingMessage, MergedTurnBatch, PluginConfig } from "../src/types.js";

function makeMsg(overrides: Partial<IncomingMessage>): IncomingMessage {
  return {
    messageId: `m_${Math.random().toString(36).slice(2)}`,
    chatType: "private",
    userId: "100000001",
    segments: [{ type: "text", text: "你好" }],
    timestampMs: 1_700_000_000_000,
    ...overrides,
  };
}

describe("MessageGateway (Whitelist, Commands, /qa 15-min TTL, Group RingBuffer)", () => {
  it("silently drops non-owner private and all group messages when phase4_enabled=false (0 DB writes)", async () => {
    const stateDb = new StateDb(":memory:");
    const config: PluginConfig = {
      ...structuredClone(DEFAULT_CONFIG),
      owner_qq: "100000001",
      phase4_enabled: false,
    };

    const onRpBatch = vi.fn<(b: MergedTurnBatch) => void>();
    const onCommand = vi.fn<(e: CommandEvent) => void>();
    const onQaMessage = vi.fn<(e: QaMessageEvent) => void>();

    const gateway = new MessageGateway({
      config,
      stateDb,
      mediaProcessor: new MediaProcessor({ stateDb }),
      handlers: { onRpBatch, onCommand, onQaMessage },
    });

    try {
      const r1 = await gateway.handleIncoming(makeMsg({ userId: "999999999", chatType: "private" }));
      expect(r1).toEqual({ status: "dropped", reason: "non_owner" });

      const r2 = await gateway.handleIncoming(
        makeMsg({ userId: "100000001", chatType: "group", groupId: "88888" }),
      );
      expect(r2).toEqual({ status: "dropped", reason: "group_disabled" });

      expect(onRpBatch).not.toHaveBeenCalled();
      expect(onCommand).not.toHaveBeenCalled();
      expect(onQaMessage).not.toHaveBeenCalled();
      expect(stateDb.getRecentRpTurns("owner_private")).toHaveLength(0);
      expect(stateDb.getQaTurns("owner")).toHaveLength(0);
    } finally {
      gateway.dispose();
      stateDb.close();
    }
  });

  it("routes /wa2 (with --agy) and commands immediately bypassing debounce", async () => {
    const stateDb = new StateDb(":memory:");
    const config: PluginConfig = {
      ...structuredClone(DEFAULT_CONFIG),
      owner_qq: "100000001",
    };

    const commands: CommandEvent[] = [];
    const onRpBatch = vi.fn();

    const gateway = new MessageGateway({
      config,
      stateDb,
      mediaProcessor: new MediaProcessor({ stateDb }),
      handlers: {
        onRpBatch,
        onCommand: (e) => {
          commands.push(e);
        },
        onQaMessage: vi.fn(),
      },
    });

    try {
      const res1 = await gateway.handleIncoming(
        makeMsg({ segments: [{ type: "text", text: "/wa2 --agy IC 机场线冬马为什么不告而别？" }] }),
      );
      expect(res1.status).toBe("command");
      expect(commands[0].command).toEqual({
        kind: "wa2",
        query: "IC 机场线冬马为什么不告而别？",
        useAgy: true,
      });

      await gateway.handleIncoming(makeMsg({ segments: [{ type: "text", text: "/diary now" }] }));
      await gateway.handleIncoming(makeMsg({ segments: [{ type: "text", text: "/status" }] }));
      await gateway.handleIncoming(makeMsg({ segments: [{ type: "text", text: "/reset_sticky" }] }));
      expect(commands.map((c) => c.command.kind)).toEqual([
        "wa2",
        "diary_now",
        "status",
        "reset_sticky",
      ]);
      expect(onRpBatch).not.toHaveBeenCalled();
    } finally {
      gateway.dispose();
      stateDb.close();
    }
  });

  it("isolates /qa on|off turns and auto-falls back to RP after 15 minutes of inactivity", async () => {
    const stateDb = new StateDb(":memory:");
    const config: PluginConfig = {
      ...structuredClone(DEFAULT_CONFIG),
      owner_qq: "100000001",
      gateway: {
        ...DEFAULT_CONFIG.gateway,
        qa_ttl_ms: 15 * 60 * 1000,
      },
    };

    let currentMs = Date.parse("2026-12-13T12:00:00.000Z");
    const qaEvents: QaMessageEvent[] = [];
    const onRpBatch = vi.fn();

    const gateway = new MessageGateway({
      config,
      stateDb,
      mediaProcessor: new MediaProcessor({ stateDb }),
      now: () => currentMs,
      handlers: {
        onRpBatch,
        onCommand: vi.fn(),
        onQaMessage: (e) => {
          qaEvents.push(e);
        },
      },
    });

    try {
      // 开启 /qa on
      await gateway.handleIncoming(makeMsg({ segments: [{ type: "text", text: "/qa on" }] }));
      expect(gateway.isOwnerQaActive(currentMs)).toBe(true);

      // 5 分钟后发消息 -> 走隔离 qa_session，写入 qa_turns
      currentMs += 5 * 60 * 1000;
      const rQa = await gateway.handleIncoming(
        makeMsg({ segments: [{ type: "text", text: "CODA 雪菜 TE 时间线怎么衔接的？" }] }),
      );
      expect(rQa).toEqual({ status: "qa_session", sessionKey: "owner" });
      expect(qaEvents).toHaveLength(1);
      expect(stateDb.getQaTurns("owner")).toHaveLength(1);

      // 超过 15 分钟无消息 -> 自动回退 RP 并清理过期 qa_turns
      currentMs += 16 * 60 * 1000;
      const rRp = await gateway.handleIncoming(
        makeMsg({ segments: [{ type: "text", text: "雪菜，今天下雪了" }] }),
      );
      expect(rRp.status).toBe("rp_queued");
      expect(gateway.isOwnerQaActive(currentMs)).toBe(false);
      expect(stateDb.getQaTurns("owner")).toHaveLength(0);

      // 再次 /qa on 后手动 /qa off 立即退出并清理
      await gateway.handleIncoming(makeMsg({ segments: [{ type: "text", text: "/qa on" }] }));
      await gateway.handleIncoming(makeMsg({ segments: [{ type: "text", text: "再问一个设定" }] }));
      expect(stateDb.getQaTurns("owner")).toHaveLength(1);
      await gateway.handleIncoming(makeMsg({ segments: [{ type: "text", text: "/qa off" }] }));
      expect(gateway.isOwnerQaActive(currentMs)).toBe(false);
      expect(stateDb.getQaTurns("owner")).toHaveLength(0);
    } finally {
      gateway.dispose();
      stateDb.close();
    }
  });

  it("maintains a 40-50 entry in-memory group RingBuffer when phase4_enabled=true", async () => {
    const stateDb = new StateDb(":memory:");
    const config: PluginConfig = {
      ...structuredClone(DEFAULT_CONFIG),
      owner_qq: "100000001",
      phase4_enabled: true,
      allowed_groups: ["55555"],
      gateway: { ...DEFAULT_CONFIG.gateway, group_ring_buffer_size: 40 },
    };

    const gateway = new MessageGateway({
      config,
      stateDb,
      mediaProcessor: new MediaProcessor({ stateDb }),
      handlers: { onRpBatch: vi.fn(), onCommand: vi.fn(), onQaMessage: vi.fn() },
    });

    try {
      for (let i = 1; i <= 50; i += 1) {
        await gateway.handleIncoming(
          makeMsg({
            chatType: "group",
            groupId: "55555",
            userId: `u_${i}`,
            segments: [{ type: "text", text: `msg_${i}` }],
          }),
        );
      }
      const recent = gateway.groupRingBuffer.getRecent("55555");
      expect(recent).toHaveLength(40);
      expect(recent[0].text).toBe("msg_11");
      expect(recent[39].text).toBe("msg_50");
    } finally {
      gateway.dispose();
      stateDb.close();
    }
  });
});
