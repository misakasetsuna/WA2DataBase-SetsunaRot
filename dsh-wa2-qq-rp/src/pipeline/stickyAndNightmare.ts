import type { StateDb } from "../db/stateDb.js";
import type { KbReader, SceneResult } from "../kb/kbReader.js";
import type { StickySlotRecord, StickySlotType } from "../types.js";

export interface StickySlotInput {
  slot_type: StickySlotType;
  ref_id: string;
  title: string;
  content: string;
  priority: number;
  sticky_turns?: number;
}

export interface StickySlotManagerOptions {
  stateDb: StateDb;
  defaultTurns?: number; // 4-6，默认 5
  maxScenes?: number;    // 默认 3
  maxLorebooks?: number; // 默认 4
  now?: () => Date;
}

/**
 * 粘性槽管理器（持久化至 sticky_slots 表）：
 * - 默认保留 5 轮（允许 4-6 轮），每轮有效 RP 后 remaining_turns - 1，归零即焚毁；
 * - 再次命中同条目刷新剩余轮数；
 * - 容量硬上限：同时最多 3 条场景块 + 4 条世界书卡片，超限按低优先级 / 最早到期淘汰；
 * - topic_shifted == true 或 /reset_sticky 时立即清空旧条目。
 */
export class StickySlotManager {
  private readonly stateDb: StateDb;
  private defaultTurns: number;
  private readonly maxScenes: number;
  private readonly maxLorebooks: number;
  private readonly now: () => Date;

  constructor(options: StickySlotManagerOptions) {
    this.stateDb = options.stateDb;
    this.defaultTurns = Math.min(10, Math.max(3, options.defaultTurns ?? 5));
    this.maxScenes = options.maxScenes ?? 3;
    this.maxLorebooks = options.maxLorebooks ?? 4;
    this.now = options.now ?? (() => new Date());
  }

  public setDefaultTurns(turns: number): void {
    if (Number.isFinite(turns)) {
      this.defaultTurns = Math.min(10, Math.max(3, Math.round(turns)));
    }
  }

  public static buildSlotKey(
    scope: string,
    slotType: StickySlotType,
    refId: string,
  ): string {
    return `${scope}:${slotType}:${refId}`;
  }

  public getActiveSlots(scope: string): StickySlotRecord[] {
    return this.stateDb.listStickySlots(scope);
  }

  public getActiveTitles(scope: string): string[] {
    return this.getActiveSlots(scope).map((s) => s.title);
  }

  /**
   * 话题切换（topic_shifted == true）或 /reset_sticky 时立即清空旧条目。
   */
  public clear(scope: string): number {
    return this.stateDb.clearStickySlots(scope);
  }

  /**
   * 每轮有效 RP 结束后调用：remaining_turns - 1，归零即焚毁。
   */
  public decayTurn(scope: string): number {
    return this.stateDb.decrementStickySlots(scope);
  }

  /**
   * 写入或刷新粘性槽条目，并强制执行容量硬上限（3 场景 + 4 世界书）。
   */
  public upsertAndEnforceCap(
    scope: string,
    items: StickySlotInput[],
  ): { active: StickySlotRecord[]; evictedKeys: string[] } {
    const nowIso = this.now().toISOString();

    for (const item of items) {
      const turns =
        item.sticky_turns !== undefined
          ? Math.min(6, Math.max(4, item.sticky_turns))
          : this.defaultTurns;
      const slotKey = StickySlotManager.buildSlotKey(scope, item.slot_type, item.ref_id);
      this.stateDb.upsertStickySlot({
        slot_key: slotKey,
        scope,
        slot_type: item.slot_type,
        ref_id: item.ref_id,
        title: item.title,
        content: item.content,
        priority: item.priority,
        remaining_turns: turns,
        updated_at: nowIso,
      });
    }

    const evictedKeys: string[] = [
      ...this.enforceTypeCap(scope, "scene", this.maxScenes),
      ...this.enforceTypeCap(scope, "lorebook", this.maxLorebooks),
    ];

    return {
      active: this.getActiveSlots(scope),
      evictedKeys,
    };
  }

  private enforceTypeCap(
    scope: string,
    slotType: StickySlotType,
    cap: number,
  ): string[] {
    const slots = this.stateDb.listStickySlots(scope, slotType);
    if (slots.length <= cap) return [];

    // 保留优先级最高、剩余轮数最多、最新更新的前 cap 条；其余淘汰
    const sorted = [...slots].sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      if (b.remaining_turns !== a.remaining_turns) return b.remaining_turns - a.remaining_turns;
      return b.updated_at.localeCompare(a.updated_at);
    });

    const toEvict = sorted.slice(cap);
    const evictedKeys: string[] = [];
    for (const slot of toEvict) {
      this.stateDb.deleteStickySlot(slot.slot_key);
      evictedKeys.push(slot.slot_key);
    }
    return evictedKeys;
  }
}

export interface NightmareEvaluationInput {
  relevance: 0 | 1 | 2;
  directInquiry?: boolean;
  userText?: string;
  keywords?: string[];
  queryVec?: Float32Array | number[] | null;
}

export interface NightmareFragment {
  chunk_id: string;
  tag: "[噩梦碎片 · 并非现实]";
  condensed_text: string;
  ephemeral_never_persist_l1: true;
  source_scene: SceneResult;
}

export interface NightmareEvaluationResult {
  triggered: boolean;
  probability: number;
  blockedByAntiStreak: boolean;
  fragment: NightmareFragment | null;
}

export interface NightmareValveOptions {
  stateDb: StateDb;
  kbReader?: KbReader;
  rng?: () => number; // 0 <= r < 1，支持单测确定性注入
  maxFragmentChars?: number; // 默认 400 字
  probRel0?: number;
  probRel1?: number;
  probRel2?: number;
}

const KV_LAST_RANDOM_NIGHTMARE_KEY = "last_turn_random_nightmare";
const DIRECT_NIGHTMARE_RE = /(噩梦|恶梦|坏梦|梦到什么|梦见什么|昨晚.*梦)/;

/**
 * 无硬锁分级噩梦触发阀：
 * - 严禁加每日硬冷却锁；
 * - relevance == 0：5% 概率触发，附加 1 条防连发保护（上一轮触发纯随机 rel=0 噩梦，本轮不再随机触发）；
 * - relevance == 1：15% 概率触发；
 * - relevance == 2：60% 概率触发（若路由或关键词判定为直接追问噩梦，则 100% 放行）；
 * - 触发后仅查 1 条 L2_NIGHTMARE 片段（<= 400 字精简版），标明 `[噩梦碎片 · 并非现实]` 且绝不写入 L1 记忆。
 */
export class NightmareValve {
  private readonly stateDb: StateDb;
  private readonly kbReader?: KbReader;
  private readonly rng: () => number;
  private readonly maxFragmentChars: number;
  private probRel0: number;
  private probRel1: number;
  private probRel2: number;

  constructor(options: NightmareValveOptions) {
    this.stateDb = options.stateDb;
    this.kbReader = options.kbReader;
    this.rng = options.rng ?? (() => Math.random());
    this.maxFragmentChars = options.maxFragmentChars ?? 400;
    this.probRel0 = options.probRel0 ?? 0.05;
    this.probRel1 = options.probRel1 ?? 0.15;
    this.probRel2 = options.probRel2 ?? 0.6;
  }

  public updateProbabilities(probs: {
    probRel0?: number;
    probRel1?: number;
    probRel2?: number;
  }): void {
    if (probs.probRel0 !== undefined) this.probRel0 = Math.min(1, Math.max(0, probs.probRel0));
    if (probs.probRel1 !== undefined) this.probRel1 = Math.min(1, Math.max(0, probs.probRel1));
    if (probs.probRel2 !== undefined) this.probRel2 = Math.min(1, Math.max(0, probs.probRel2));
  }

  public evaluate(input: NightmareEvaluationInput): NightmareEvaluationResult {
    const prevWasRandom = this.stateDb.getKv(KV_LAST_RANDOM_NIGHTMARE_KEY) === "1";
    const isDirect =
      Boolean(input.directInquiry) ||
      (typeof input.userText === "string" && DIRECT_NIGHTMARE_RE.test(input.userText));

    let probability = 0;
    let blockedByAntiStreak = false;

    if (input.relevance === 0) {
      if (prevWasRandom) {
        probability = 0;
        blockedByAntiStreak = true;
      } else {
        probability = this.probRel0;
      }
    } else if (input.relevance === 1) {
      probability = this.probRel1;
    } else {
      probability = isDirect ? 1.0 : this.probRel2;
    }

    const roll = this.rng();
    const triggered = probability > 0 && roll < probability;

    // 仅记录“本轮是否触发了 relevance === 0 纯随机噩梦”，用于下一轮防连发
    if (triggered && input.relevance === 0) {
      this.stateDb.setKv(KV_LAST_RANDOM_NIGHTMARE_KEY, "1");
    } else {
      this.stateDb.setKv(KV_LAST_RANDOM_NIGHTMARE_KEY, "0");
    }

    if (!triggered) {
      return {
        triggered: false,
        probability,
        blockedByAntiStreak,
        fragment: null,
      };
    }

    let fragment: NightmareFragment | null = null;
    if (this.kbReader) {
      const kw = input.keywords && input.keywords.length > 0 ? input.keywords : ["冬马", "机场", "背叛", "雪"];
      const hits = this.kbReader.searchNightmareScenes(kw, input.queryVec, 1);
      if (hits.length > 0) {
        const scene = hits[0];
        const rawBody = scene.summary || scene.zh_text;
        const body =
          rawBody.length > this.maxFragmentChars
            ? rawBody.slice(0, this.maxFragmentChars - 1) + "…"
            : rawBody;
        fragment = {
          chunk_id: scene.chunk_id,
          tag: "[噩梦碎片 · 并非现实]",
          condensed_text: `[噩梦碎片 · 并非现实]\n${body}`,
          ephemeral_never_persist_l1: true,
          source_scene: scene,
        };
      }
    }

    return {
      triggered: true,
      probability,
      blockedByAntiStreak: false,
      fragment,
    };
  }
}
