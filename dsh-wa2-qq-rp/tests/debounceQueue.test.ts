import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DebounceQueue } from "../src/gateway/debounceQueue.js";
import type { MergedTurnBatch, ProcessedMessage } from "../src/types.js";

function makeProcessed(text: string, ts = Date.now()): ProcessedMessage {
  return {
    original: {
      messageId: `msg_${Math.random().toString(36).slice(2)}`,
      chatType: "private",
      userId: "100000001",
      segments: [{ type: "text", text }],
      timestampMs: ts,
    },
    text,
    hasMedia: false,
    isVoice: false,
    imageCaptions: [],
  };
}

describe("DebounceQueue (4s merge, 12s max force-flush, serial mutex + pending_buffer)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("merges burst messages within 4s debounce window and resets countdown", async () => {
    const batches: MergedTurnBatch[] = [];
    const queue = new DebounceQueue({
      debounceMs: 4000,
      maxWindowMs: 12000,
      onFlush: (b) => {
        batches.push(b);
      },
    });

    try {
      queue.enqueue("owner_private", "owner", makeProcessed("雪菜"));
      await vi.advanceTimersByTimeAsync(2500);
      expect(batches).toHaveLength(0);

      queue.enqueue("owner_private", "owner", makeProcessed("你在吗"));
      await vi.advanceTimersByTimeAsync(2500);
      expect(batches).toHaveLength(0); // countdown reset

      queue.enqueue("owner_private", "owner", makeProcessed("今晚一起吃饭吗"));
      await vi.advanceTimersByTimeAsync(4000);
      expect(batches).toHaveLength(1);
      expect(batches[0].mergedText).toBe("雪菜\n你在吗\n今晚一起吃饭吗");
      expect(batches[0].messages).toHaveLength(3);
    } finally {
      queue.dispose();
    }
  });

  it("force-flushes at 12s max window even under continuous typing every 3s", async () => {
    const batches: MergedTurnBatch[] = [];
    const queue = new DebounceQueue({
      debounceMs: 4000,
      maxWindowMs: 12000,
      onFlush: (b) => {
        batches.push(b);
      },
    });

    try {
      queue.enqueue("owner_private", "owner", makeProcessed("第1句"));
      await vi.advanceTimersByTimeAsync(3000);
      queue.enqueue("owner_private", "owner", makeProcessed("第2句"));
      await vi.advanceTimersByTimeAsync(3000);
      queue.enqueue("owner_private", "owner", makeProcessed("第3句"));
      await vi.advanceTimersByTimeAsync(3000);
      queue.enqueue("owner_private", "owner", makeProcessed("第4句"));
      expect(batches).toHaveLength(0);

      // t = 12000ms -> 强制封窗
      await vi.advanceTimersByTimeAsync(3000);
      expect(batches).toHaveLength(1);
      expect(batches[0].mergedText).toBe("第1句\n第2句\n第3句\n第4句");
    } finally {
      queue.dispose();
    }
  });

  it("serializes in-flight turns via mutex and merges pending_buffer without concurrent collision", async () => {
    let activeConcurrency = 0;
    let maxObservedConcurrency = 0;
    const batches: MergedTurnBatch[] = [];
    let releaseFirstTurn!: () => void;

    const queue = new DebounceQueue({
      debounceMs: 4000,
      maxWindowMs: 12000,
      onFlush: async (batch) => {
        activeConcurrency += 1;
        maxObservedConcurrency = Math.max(maxObservedConcurrency, activeConcurrency);
        batches.push(batch);
        if (batches.length === 1) {
          await new Promise<void>((resolve) => {
            releaseFirstTurn = resolve;
          });
        }
        activeConcurrency -= 1;
      },
    });

    try {
      queue.enqueue("owner_private", "owner", makeProcessed("第一轮消息"));
      await vi.advanceTimersByTimeAsync(4000);

      expect(batches).toHaveLength(1);
      expect(queue.isInFlight("owner")).toBe(true);

      // 第一轮仍在生成回复时，新消息到达 -> 进入 pending_buffer，绝不并发触发第二轮
      queue.enqueue("owner_private", "owner", makeProcessed("插话A"));
      queue.enqueue("owner_private", "owner", makeProcessed("插话B"));
      await vi.advanceTimersByTimeAsync(10000);
      expect(batches).toHaveLength(1);
      expect(maxObservedConcurrency).toBe(1);

      // 第一轮完成 -> 立即合并 pending_buffer 拉起第二轮
      releaseFirstTurn();
      await vi.advanceTimersByTimeAsync(0);

      expect(batches).toHaveLength(2);
      expect(batches[1].mergedText).toBe("插话A\n插话B");
      expect(maxObservedConcurrency).toBe(1);
      expect(queue.isInFlight("owner")).toBe(false);
    } finally {
      queue.dispose();
    }
  });
});
