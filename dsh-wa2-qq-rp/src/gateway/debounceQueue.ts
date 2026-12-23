import type { MergedTurnBatch, MessageScope, ProcessedMessage } from "../types.js";

export interface DebounceQueueOptions {
  debounceMs?: number;
  maxWindowMs?: number;
  now?: () => number;
  onFlush: (batch: MergedTurnBatch) => Promise<void> | void;
}

interface SessionBucket {
  scope: MessageScope;
  sessionKey: string;
  userId: string;
  groupId?: string;
  buffer: ProcessedMessage[];
  pendingBuffer: ProcessedMessage[];
  windowStartMs: number | null;
  debounceTimer: ReturnType<typeof setTimeout> | null;
  maxWindowTimer: ReturnType<typeof setTimeout> | null;
  inFlight: boolean;
}

/**
 * 连发防抖 + 12s 强制封窗 + 串行互斥锁（pending_buffer）。
 * - 普通 RP 消息启动 4s 防抖窗口（可配 3-5s），窗口内续发按换行合并并重置倒计时；
 * - 最长 12s 强制封窗触发；
 * - 若当前正在生成回复（inFlight），新消息绝不并发触发第二轮，暂存 pending_buffer，
 *   待本轮完成后立即合并拉起下一轮。
 * - dispose() 清空全部定时器，满足 DSH ctx.effect 零残留要求。
 */
export class DebounceQueue {
  private debounceMs: number;
  private maxWindowMs: number;
  private readonly now: () => number;
  private readonly onFlush: (batch: MergedTurnBatch) => Promise<void> | void;
  private readonly buckets = new Map<string, SessionBucket>();
  private disposed = false;

  constructor(options: DebounceQueueOptions) {
    this.debounceMs = options.debounceMs ?? 4000;
    this.maxWindowMs = options.maxWindowMs ?? 12000;
    this.now = options.now ?? (() => Date.now());
    this.onFlush = options.onFlush;
  }

  public updateWindow(opts: { debounceMs?: number; maxWindowMs?: number }): void {
    if (opts.debounceMs !== undefined && Number.isFinite(opts.debounceMs)) {
      this.debounceMs = Math.max(100, opts.debounceMs);
    }
    if (opts.maxWindowMs !== undefined && Number.isFinite(opts.maxWindowMs)) {
      this.maxWindowMs = Math.max(this.debounceMs, opts.maxWindowMs);
    }
  }

  public enqueue(
    scope: MessageScope,
    sessionKey: string,
    msg: ProcessedMessage,
  ): void {
    if (this.disposed) return;

    let bucket = this.buckets.get(sessionKey);
    if (!bucket) {
      bucket = {
        scope,
        sessionKey,
        userId: msg.original.userId,
        groupId: msg.original.groupId,
        buffer: [],
        pendingBuffer: [],
        windowStartMs: null,
        debounceTimer: null,
        maxWindowTimer: null,
        inFlight: false,
      };
      this.buckets.set(sessionKey, bucket);
    }

    // 串行互斥锁：若正在执行回复，绝不并发触发，直接落入 pendingBuffer
    if (bucket.inFlight) {
      bucket.pendingBuffer.push(msg);
      return;
    }

    bucket.scope = scope;
    bucket.buffer.push(msg);

    const currentNow = this.now();
    if (bucket.windowStartMs === null) {
      bucket.windowStartMs = currentNow;
    }

    // 重置防抖定时器
    if (bucket.debounceTimer !== null) {
      clearTimeout(bucket.debounceTimer);
      bucket.debounceTimer = null;
    }

    const elapsed = currentNow - bucket.windowStartMs;
    const remainingMax = this.maxWindowMs - elapsed;

    if (remainingMax <= 0) {
      this.flushBucket(bucket);
      return;
    }

    // 启动最长强制封窗定时器（同一窗口只设一次）
    if (bucket.maxWindowTimer === null) {
      bucket.maxWindowTimer = setTimeout(() => {
        bucket!.maxWindowTimer = null;
        this.flushBucket(bucket!);
      }, remainingMax);
    }

    const waitMs = Math.min(this.debounceMs, remainingMax);
    bucket.debounceTimer = setTimeout(() => {
      bucket!.debounceTimer = null;
      this.flushBucket(bucket!);
    }, waitMs);
  }

  public isInFlight(sessionKey: string): boolean {
    return this.buckets.get(sessionKey)?.inFlight ?? false;
  }

  public getPendingCount(sessionKey: string): number {
    const b = this.buckets.get(sessionKey);
    return b ? b.buffer.length + b.pendingBuffer.length : 0;
  }

  public dispose(): void {
    this.disposed = true;
    for (const bucket of this.buckets.values()) {
      this.clearTimers(bucket);
      bucket.buffer.length = 0;
      bucket.pendingBuffer.length = 0;
    }
    this.buckets.clear();
  }

  private clearTimers(bucket: SessionBucket): void {
    if (bucket.debounceTimer !== null) {
      clearTimeout(bucket.debounceTimer);
      bucket.debounceTimer = null;
    }
    if (bucket.maxWindowTimer !== null) {
      clearTimeout(bucket.maxWindowTimer);
      bucket.maxWindowTimer = null;
    }
  }

  private flushBucket(bucket: SessionBucket): void {
    if (this.disposed || bucket.inFlight) return;
    this.clearTimers(bucket);

    const messages = bucket.buffer.splice(0, bucket.buffer.length);
    const startedAtMs = bucket.windowStartMs ?? this.now();
    bucket.windowStartMs = null;

    if (messages.length === 0) return;

    void this.runSerialLoop(bucket, messages, startedAtMs);
  }

  private async runSerialLoop(
    bucket: SessionBucket,
    initialMessages: ProcessedMessage[],
    initialStartedAtMs: number,
  ): Promise<void> {
    bucket.inFlight = true;
    let currentMessages = initialMessages;
    let startedAtMs = initialStartedAtMs;

    try {
      while (!this.disposed && currentMessages.length > 0) {
        const lastMsg = currentMessages[currentMessages.length - 1];
        const batch: MergedTurnBatch = {
          scope: bucket.scope,
          sessionKey: bucket.sessionKey,
          userId: lastMsg?.original.userId ?? bucket.userId,
          groupId: bucket.groupId,
          nickname: lastMsg?.original.nickname,
          replyToMessageId: lastMsg?.original.messageId,
          messages: currentMessages,
          mergedText: currentMessages
            .map((m) => m.text)
            .filter((t) => t.length > 0)
            .join("\n"),
          hasMedia: currentMessages.some((m) => m.hasMedia),
          isVoice: currentMessages.some((m) => m.isVoice),
          startedAtMs,
          flushedAtMs: this.now(),
        };

        await this.onFlush(batch);

        // 本轮结束后立即检查 pendingBuffer，若有积压消息则合并拉起下一轮
        if (!this.disposed && bucket.pendingBuffer.length > 0) {
          currentMessages = bucket.pendingBuffer.splice(0, bucket.pendingBuffer.length);
          startedAtMs = currentMessages[0]?.original.timestampMs ?? this.now();
        } else {
          currentMessages = [];
        }
      }
    } finally {
      bucket.inFlight = false;
    }
  }
}
