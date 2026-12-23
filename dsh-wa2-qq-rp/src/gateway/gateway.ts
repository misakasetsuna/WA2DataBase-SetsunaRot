import type { StateDb } from "../db/stateDb.js";
import type {
  IncomingMessage,
  MergedTurnBatch,
  MessageScope,
  ParsedCommand,
  PluginConfig,
  ProcessedMessage,
} from "../types.js";
import { parseCommand } from "./commandParser.js";
import { DebounceQueue } from "./debounceQueue.js";
import type { MediaProcessor } from "./mediaProcessor.js";

export interface RingBufferEntry {
  messageId: string;
  userId: string;
  nickname?: string;
  text: string;
  timestampMs: number;
}

/**
 * 群聊内存环形缓冲区（40-50 条，Phase 4 预留）。
 */
export class GroupRingBuffer {
  private readonly capacity: number;
  private readonly buffers = new Map<string, RingBufferEntry[]>();

  constructor(capacity = 45) {
    this.capacity = Math.min(50, Math.max(40, capacity));
  }

  public push(groupId: string, entry: RingBufferEntry): void {
    let arr = this.buffers.get(groupId);
    if (!arr) {
      arr = [];
      this.buffers.set(groupId, arr);
    }
    arr.push(entry);
    if (arr.length > this.capacity) {
      arr.splice(0, arr.length - this.capacity);
    }
  }

  public getRecent(groupId: string, limit = this.capacity): RingBufferEntry[] {
    const arr = this.buffers.get(groupId) ?? [];
    return arr.slice(-limit);
  }

  public updateLatestText(groupId: string, messageId: string, newText: string): void {
    const arr = this.buffers.get(groupId);
    if (!arr) return;
    for (let i = arr.length - 1; i >= 0; i -= 1) {
      if (arr[i].messageId === messageId) {
        arr[i] = { ...arr[i], text: newText };
        return;
      }
    }
  }

  public getCapacity(): number {
    return this.capacity;
  }

  public clear(): void {
    this.buffers.clear();
  }
}

export interface CommandEvent {
  scope: MessageScope;
  sessionKey: string;
  command: ParsedCommand;
  message: ProcessedMessage;
}

export interface QaMessageEvent {
  scope: "owner_qa" | "group_qa";
  sessionKey: string;
  message: ProcessedMessage;
}

export interface GatewayHandlers {
  onRpBatch: (batch: MergedTurnBatch) => Promise<void> | void;
  onCommand: (event: CommandEvent) => Promise<void> | void;
  onQaMessage: (event: QaMessageEvent) => Promise<void> | void;
}

export interface GatewayOptions {
  config: PluginConfig;
  stateDb: StateDb;
  mediaProcessor: MediaProcessor;
  handlers: GatewayHandlers;
  groupRpCooldownMs?: number; // 默认 8s
  groupQaCooldownMs?: number; // 默认 15s
  now?: () => number;
}

export type GatewayRouteOutcome =
  | {
      status: "dropped";
      reason: "non_owner" | "group_disabled" | "group_not_allowed" | "qa_cooldown";
    }
  | { status: "buffered"; groupId: string; reason?: "not_woken" | "rp_cooldown" }
  | { status: "command"; command: ParsedCommand }
  | { status: "qa_session"; sessionKey: string }
  | { status: "rp_queued"; scope: MessageScope; sessionKey: string };

const GROUP_RP_PREFIX_RE = /^(?:\/rp\s+|#雪菜\s*)/i;
const MAX_SENT_MESSAGE_INDEX = 500;

/**
 * 轻量无模型文本提取（供群聊唤醒与冷却闸门使用）：
 * 仅提取 text 段与 [图片]/[语音] 轻量占位，绝对不调用 mediaProcessor / visionClient。
 */
export function extractPlainTextForGate(msg: IncomingMessage): string {
  const parts: string[] = [];
  for (const seg of msg.segments) {
    if (seg.type === "text") {
      if (seg.text) parts.push(seg.text);
    } else if (seg.type === "image" || seg.type === "mface") {
      parts.push("[图片]");
    } else if (seg.type === "record") {
      parts.push("[语音]");
    }
  }
  const joined = parts.join(" ").replace(/\s+/g, " ").trim();
  if (joined) return joined;
  return (msg.rawText ?? "").replace(/\[CQ:[^\]]+\]/g, "").trim();
}

/**
 * 第 1 层权限网关：
 * - 第一跳硬校验 user_id === config.owner_qq；
 * - 一期（phase4_enabled: false）非 Owner 私聊与全部群聊静默丢弃（0 检索、0 调模型、0 落库）；
 * - 富媒体与表情预处理；
 * - 指令即时分流（全部跳过防抖）；
 * - /qa on|off 多轮考据隔离 + 15 分钟自动过期回退 RP；
 * - 普通 RP 消息进入防抖队列与串行互斥锁。
 */
export class MessageGateway {
  private readonly config: PluginConfig;
  private readonly stateDb: StateDb;
  private readonly mediaProcessor: MediaProcessor;
  private readonly handlers: GatewayHandlers;
  private readonly now: () => number;
  private groupRpCooldownMs: number;
  private groupQaCooldownMs: number;
  public readonly debounceQueue: DebounceQueue;
  public readonly groupRingBuffer: GroupRingBuffer;

  // Owner 专属 /qa 多轮考据状态：记录最后活跃时间戳（null 表示未开启）
  private ownerQaLastActiveMs: number | null = null;
  // 滚动保留最近 500 条机器人发出的消息类型（区分引用 RP 还是 [考据]）
  private readonly sentMessageTypes = new Map<string, "rp" | "qa">();
  // 单群 RP 8s 冷却、单人 (groupId:userId) /wa2 15s 冷却
  private readonly lastGroupRpAtMs = new Map<string, number>();
  private readonly lastGroupQaAtMs = new Map<string, number>();

  constructor(options: GatewayOptions) {
    this.config = options.config;
    this.stateDb = options.stateDb;
    this.mediaProcessor = options.mediaProcessor;
    this.handlers = options.handlers;
    this.now = options.now ?? (() => Date.now());
    this.groupRpCooldownMs =
      options.groupRpCooldownMs ?? options.config.phase4.group_rp_cooldown_sec * 1000;
    this.groupQaCooldownMs =
      options.groupQaCooldownMs ?? options.config.phase4.group_qa_cooldown_sec * 1000;
    this.groupRingBuffer = new GroupRingBuffer(options.config.gateway.group_ring_buffer_size);
    this.debounceQueue = new DebounceQueue({
      debounceMs: options.config.gateway.debounce_ms,
      maxWindowMs: options.config.gateway.max_window_ms,
      now: this.now,
      onFlush: options.handlers.onRpBatch,
    });
  }

  public updateCooldowns(opts: { groupRpCooldownMs?: number; groupQaCooldownMs?: number }): void {
    if (opts.groupRpCooldownMs !== undefined && Number.isFinite(opts.groupRpCooldownMs)) {
      this.groupRpCooldownMs = Math.max(0, opts.groupRpCooldownMs);
    }
    if (opts.groupQaCooldownMs !== undefined && Number.isFinite(opts.groupQaCooldownMs)) {
      this.groupQaCooldownMs = Math.max(0, opts.groupQaCooldownMs);
    }
  }

  public recordSentMessage(messageId: string | undefined | void, kind: "rp" | "qa"): void {
    if (!messageId) return;
    if (this.sentMessageTypes.has(messageId)) {
      this.sentMessageTypes.delete(messageId);
    }
    this.sentMessageTypes.set(messageId, kind);
    while (this.sentMessageTypes.size > MAX_SENT_MESSAGE_INDEX) {
      const oldest = this.sentMessageTypes.keys().next().value;
      if (oldest !== undefined) this.sentMessageTypes.delete(oldest);
      else break;
    }
  }

  public getSentMessageType(messageId?: string): "rp" | "qa" | undefined {
    return messageId ? this.sentMessageTypes.get(messageId) : undefined;
  }

  public isOwnerQaActive(currentMs = this.now()): boolean {
    if (this.ownerQaLastActiveMs === null) return false;
    if (currentMs - this.ownerQaLastActiveMs >= this.config.gateway.qa_ttl_ms) {
      this.ownerQaLastActiveMs = null;
      this.stateDb.pruneExpiredQaTurns(currentMs, this.config.gateway.qa_ttl_ms);
      return false;
    }
    return true;
  }

  public async handleIncoming(msg: IncomingMessage): Promise<GatewayRouteOutcome> {
    const isOwner = msg.userId === this.config.owner_qq;

    // ── 第一跳：硬白名单校验（0 检索、0 调模型、0 落库）──
    if (msg.chatType === "private") {
      if (!isOwner) {
        return { status: "dropped", reason: "non_owner" };
      }
    } else {
      // 群聊消息
      if (!this.config.phase4_enabled) {
        return { status: "dropped", reason: "group_disabled" };
      }
      const gid = msg.groupId ?? "";
      if (!gid || !this.config.allowed_groups.includes(gid)) {
        return { status: "dropped", reason: "group_not_allowed" };
      }
    }

    const currentMs = this.now();

    // ── 群聊分支（Phase 4：先轻量文本判唤醒与冷却，未唤醒/冷却期 0 次识图 API 调用）──
    if (msg.chatType === "group" && msg.groupId) {
      const groupId = msg.groupId;
      const gateText = extractPlainTextForGate(msg);
      const replyId =
        msg.replyMessageId ??
        msg.segments.find((s): s is { type: "reply"; id: string } => s.type === "reply")?.id;
      const repliedKind = this.getSentMessageType(replyId);
      const cmd = parseCommand(gateText);

      // 1) 群聊考据唤醒（/wa2 <问题> 或引用机器人发出的 [考据] 消息），绝不写入 RingBuffer
      const isGroupWa2 = cmd?.kind === "wa2";
      const isReplyToQa = repliedKind === "qa";
      if (isGroupWa2 || isReplyToQa) {
        if (!this.config.phase4.group_qa_enabled) {
          return { status: "dropped", reason: "group_disabled" };
        }
        const qaCooldownKey = `${groupId}:${msg.userId}`;
        const lastQa = this.lastGroupQaAtMs.get(qaCooldownKey) ?? 0;
        if (lastQa > 0 && currentMs - lastQa < this.groupQaCooldownMs) {
          return { status: "dropped", reason: "qa_cooldown" };
        }
        this.lastGroupQaAtMs.set(qaCooldownKey, currentMs);

        // 通过考据闸门后再执行富媒体预处理
        const processed = await this.mediaProcessor.process(msg);
        const sessionKey = `${groupId}:${msg.userId}`;
        this.stateDb.pruneExpiredQaTurns(currentMs, this.config.gateway.qa_ttl_ms);

        if (isGroupWa2) {
          // 群聊强制忽略 --agy，群友 0 消耗 agy 配额；且写入 qa_turns 支持后续引用追问
          const queryText = cmd.query || "请概述白色相簿2的核心时间线";
          this.stateDb.insertQaTurn(sessionKey, "user", queryText, new Date(currentMs).toISOString());
          await this.handlers.onCommand({
            scope: "group_qa",
            sessionKey,
            command: { kind: "wa2", query: queryText, useAgy: false },
            message: processed,
          });
          return { status: "command", command: { kind: "wa2", query: queryText, useAgy: false } };
        }

        // 引用机器人 [考据] 消息连续追问（保留 3-5 轮、15 分钟过期）
        this.stateDb.insertQaTurn(sessionKey, "user", processed.text, new Date(currentMs).toISOString());
        await this.handlers.onQaMessage({
          scope: "group_qa",
          sessionKey,
          message: processed,
        });
        return { status: "qa_session", sessionKey };
      }

      // 2) 群聊禁止 Owner 专属指令（/qa on|off、/diary now、/reset_sticky、/status）
      if (cmd) {
        return { status: "dropped", reason: "non_owner" };
      }

      // 3) 普通群聊消息先以轻量文本（含 [图片] 占位）写入纯净化 RingBuffer（已排除 /wa2 与 [考据]）
      this.groupRingBuffer.push(groupId, {
        messageId: msg.messageId,
        userId: msg.userId,
        nickname: msg.nickname,
        text: gateText,
        timestampMs: msg.timestampMs,
      });

      // 4) 群 RP 显式唤醒闸门：@机器人 / 引用 RP 消息 / 配置的 wake_prefixes（默认 /rp 、#雪菜 ）
      const isAtBot =
        Boolean(msg.isMentionBot) ||
        (Boolean(msg.selfId) &&
          msg.segments.some((s) => s.type === "at" && s.qq === msg.selfId));
      const isReplyToRp = repliedKind === "rp";
      const wakePrefixes =
        this.config.phase4.wake_prefixes.length > 0
          ? this.config.phase4.wake_prefixes
          : ["/rp ", "#雪菜 "];
      const matchedPrefix = wakePrefixes.find((p) =>
        gateText.toLowerCase().startsWith(p.toLowerCase()),
      );
      const hasRpPrefix = Boolean(matchedPrefix) || GROUP_RP_PREFIX_RE.test(gateText);

      if (!isAtBot && !isReplyToRp && !hasRpPrefix) {
        return { status: "buffered", groupId, reason: "not_woken" };
      }

      // 5) 单群 RP 冷却防刷屏（冷却期内 0 次识图）
      const lastRp = this.lastGroupRpAtMs.get(groupId) ?? 0;
      if (this.groupRpCooldownMs > 0 && lastRp > 0 && currentMs - lastRp < this.groupRpCooldownMs) {
        return { status: "buffered", groupId, reason: "rp_cooldown" };
      }
      this.lastGroupRpAtMs.set(groupId, currentMs);

      // 6) 仅当群消息真正通过唤醒与冷却闸门即将回复时，才调用真实识图并更新 RingBuffer
      const processed = await this.mediaProcessor.process(msg);
      this.groupRingBuffer.updateLatestText(groupId, msg.messageId, processed.text);

      // 剥离唤醒前缀后送入群 RP 队列
      const strippedText =
        (matchedPrefix
          ? processed.text.slice(matchedPrefix.length).trim()
          : processed.text.replace(GROUP_RP_PREFIX_RE, "").trim()) || processed.text;
      const cleanedProcessed: ProcessedMessage = { ...processed, text: strippedText };
      const sessionKey = `group:${groupId}`;
      this.debounceQueue.enqueue("group_rp", sessionKey, cleanedProcessed);
      return { status: "rp_queued", scope: "group_rp", sessionKey };
    }

    // ── 第二跳（Owner 私聊）：富媒体与表情预处理 ──
    const processed = await this.mediaProcessor.process(msg);

    // ── 第三跳（Owner 私聊）：指令即时分流（全部跳过防抖）──
    const cmd = parseCommand(processed.text);
    if (cmd) {
      if (cmd.kind === "qa") {
        if (!isOwner) {
          return { status: "dropped", reason: "non_owner" };
        }
        if (cmd.action === "on") {
          this.ownerQaLastActiveMs = currentMs;
          this.stateDb.pruneExpiredQaTurns(currentMs, this.config.gateway.qa_ttl_ms);
        } else {
          this.ownerQaLastActiveMs = null;
          this.stateDb.clearQaSession("owner");
        }
      }

      const scope: MessageScope =
        cmd.kind === "wa2" || cmd.kind === "qa" ? "owner_qa" : "owner_private";

      await this.handlers.onCommand({
        scope,
        sessionKey: "owner",
        command: cmd,
        message: processed,
      });

      return { status: "command", command: cmd };
    }

    // ── 第四跳：Owner 多轮考据模式隔离（15 分钟自动过期回退 RP）──
    if (isOwner && this.isOwnerQaActive(currentMs)) {
      this.ownerQaLastActiveMs = currentMs;
      const sessionKey = "owner";
      this.stateDb.insertQaTurn(
        sessionKey,
        "user",
        processed.text,
        new Date(currentMs).toISOString(),
      );
      await this.handlers.onQaMessage({
        scope: "owner_qa",
        sessionKey,
        message: processed,
      });
      return { status: "qa_session", sessionKey };
    }

    // ── 第五跳：Owner 普通 RP 消息进入防抖队列 + 串行互斥锁 ──
    this.debounceQueue.enqueue("owner_private", "owner", processed);
    return { status: "rp_queued", scope: "owner_private", sessionKey: "owner" };
  }

  public dispose(): void {
    this.debounceQueue.dispose();
    this.groupRingBuffer.clear();
  }
}
