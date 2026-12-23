import type { ProfileFactRow, PromptTraceInput, RpTurnRow, StateDb } from "../db/stateDb.js";
import { formatBeijingFull } from "../utils/time.js";

export interface MemoryCompressionOutput {
  summary: string; // 80-150 字结构化事件卡
  tags: string[];
  importance: number;
  profileFacts: Array<{ category: string; fact_text: string; weight?: number }>;
}

export interface ConsolidatedProfileFact {
  category: string;
  fact_text: string;
  weight?: number;
}

export interface MemoryLlmClient {
  compressTurns(turns: RpTurnRow[], nowMs?: number): Promise<MemoryCompressionOutput>;
  consolidateProfileFacts?(
    facts: ProfileFactRow[],
    currentBeijingTime: string,
  ): Promise<ConsolidatedProfileFact[]>;
}

export interface OpenAiCompatMemoryLlmOptions {
  baseUrl: string;
  apiKey?: string;
  apiKeyEnv?: string;
  model: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  onPromptTrace?: (trace: PromptTraceInput) => void;
  getConfig?: () => {
    baseUrl: string;
    apiKey?: string;
    apiKeyEnv?: string;
    model: string;
    timeoutMs?: number;
  };
}

const VALID_FACT_CATEGORIES = new Set([
  "身份",
  "偏好",
  "生活作息",
  "重要关系",
  "长期目标",
  "近期大事",
]);

const GENERIC_TAGS = new Set(["日常对话", "聊天", "日常", "对话", "闲聊", "互动"]);

export const COMPRESS_SYSTEM_PROMPT = `你是小木曾雪菜 QQ RP 机器人的长时记忆压卡器。
请将下面一段刚滑出活跃窗口的私聊对话浓缩为结构化记忆，仅输出严格 JSON（不要输出任何额外文字）：
{
  "summary": string,       // 80-150 字，精炼记录发生了什么，务必保留具体人名、地名、作品名、课程/事件名、重要约定与结果，方便未来跨月检索
  "tags": string[],        // 3-6 个高信息量中文实体/主题关键词，严禁填“日常对话”“聊天”等空泛标签
  "importance": number,    // 0-100 整数：普通闲聊 40-60，重要约定/里程碑/情绪深谈 75-95
  "profileFacts": [        // 0-3 条：仅提炼值得跨月/跨年记住的长期个人事实；严禁把一次性琐事（如“今晚吃面”“刚下课”）写入画像；无新长期事实则返回 []
    {
      "category": "身份" | "偏好" | "生活作息" | "重要关系" | "长期目标" | "近期大事",
      "fact_text": string, // 简明一句（<= 45 字）
      "weight": number     // 50-85 整数
    }
  ]
}
【绝对日期铁律】
1. summary 与 profileFacts 中严禁出现任何相对时间词（绝对禁止“今天/明天/后天/昨天/前天/今晚/明早/本周/下周/上周/这周/下个月/过两天”等）；
2. 所有涉及日期的事项必须依据【当前基准北京时间】与星期几，换算为明确的绝对日期（如 2026-12-25、12月25日、2027年1月）；
3. 若对话中无法推算确切日期，则省略时间副词，只记录客观事件或偏好本身。`;

export const CONSOLIDATE_SYSTEM_PROMPT = `你是用户长期画像整理助手。
请结合当前北京时间，对用户当前的长期画像列表进行去重合并与过时清理，仅输出严格 JSON（不要输出任何额外文字）：
{
  "facts": [
    {
      "category": "身份" | "偏好" | "生活作息" | "重要关系" | "长期目标" | "近期大事",
      "fact_text": string,
      "weight": number // 40-85 整数
    }
  ]
}
规则：
1. 合并语义重复或高度相似的条目，保留信息最完整的一条；
2. 移除明显已经过时的一次性短期近况（如几个月前的某次考试/某顿饭/某天熬夜）；
3. 保留长期稳定的身份、喜好、习惯、重要关系与长期目标；
4. 总条数控制在 18 条以内，不要编造原列表没有的事实；
5. 【绝对日期铁律】严禁保留或输出任何相对时间词（如“今天/明天/后天/昨天/前天/今晚/明早/本周/下周/上周/这周/下个月/过两天”）。整理历史条目时，请结合各条目的 updated_at 与 current_beijing_time 将残留相对时间换算为绝对日期；推算不出则改写为无相对时间的纯稳定特征，或直接清理过期的一次性日程。`;

function stripJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const m = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return m ? m[1].trim() : trimmed;
}

/**
 * 生产默认 DeepSeek 压卡 & 画像整理客户端（复用 config.router 现有配置，零新增环境变量）。
 */
export class OpenAiCompatMemoryLlmClient implements MemoryLlmClient {
  private readonly options: OpenAiCompatMemoryLlmOptions;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OpenAiCompatMemoryLlmOptions) {
    this.options = options;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private resolveConfig() {
    return this.options.getConfig ? this.options.getConfig() : this.options;
  }

  private resolveApiKey(cfg: { apiKey?: string; apiKeyEnv?: string }): string {
    return (
      cfg.apiKey?.trim() ||
      (cfg.apiKeyEnv ? (process.env[cfg.apiKeyEnv] ?? "").trim() : "")
    );
  }

  private emitTrace(trace: PromptTraceInput): void {
    if (!this.options.onPromptTrace) return;
    try {
      this.options.onPromptTrace(trace);
    } catch {
      // ignore
    }
  }

  private async completeJson(
    systemPrompt: string,
    userPrompt: string,
    taskType: "memory_compress" | "profile_consolidate",
  ): Promise<unknown> {
    const t0 = performance.now();
    const cfg = this.resolveConfig();
    const apiKey = this.resolveApiKey(cfg);
    if (!apiKey) {
      const errMsg = `MemoryLlm API key missing (env: ${cfg.apiKeyEnv ?? "DEEPSEEK_API_KEY"})`;
      this.emitTrace({
        channel: "router",
        task_type: taskType,
        scope: "owner_private",
        model: cfg.model,
        system_prompt: systemPrompt,
        user_prompt: userPrompt,
        duration_ms: Math.round(performance.now() - t0),
        ok: false,
        error_text: errMsg,
      });
      throw new Error(errMsg);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), cfg.timeoutMs ?? 15_000);
    try {
      const url = `${cfg.baseUrl.replace(/\/+$/, "")}/chat/completions`;
      const res = await this.fetchImpl(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: cfg.model,
          temperature: 0.2,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`MemoryLlm HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const raw = data.choices?.[0]?.message?.content ?? "{}";
      this.emitTrace({
        channel: "router",
        task_type: taskType,
        scope: "owner_private",
        model: cfg.model,
        system_prompt: systemPrompt,
        user_prompt: userPrompt,
        response_text: raw,
        duration_ms: Math.round(performance.now() - t0),
        ok: true,
      });
      return JSON.parse(stripJsonFence(raw));
    } catch (err) {
      this.emitTrace({
        channel: "router",
        task_type: taskType,
        scope: "owner_private",
        model: cfg.model,
        system_prompt: systemPrompt,
        user_prompt: userPrompt,
        duration_ms: Math.round(performance.now() - t0),
        ok: false,
        error_text: err instanceof Error ? err.message : String(err),
      });
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  public async compressTurns(turns: RpTurnRow[], nowMs?: number): Promise<MemoryCompressionOutput> {
    const lastTurnMs = turns.length > 0 ? Date.parse(turns[turns.length - 1].created_at) : NaN;
    const refMs = Number.isFinite(nowMs) ? nowMs! : Number.isFinite(lastTurnMs) ? lastTurnMs : Date.now();
    const benchTime = formatBeijingFull(refMs);
    const transcript = turns
      .map((t) => `[${t.logic_date}] ${t.role === "assistant" ? "雪菜" : "对方"}：${t.content}`)
      .join("\n");
    const userPrompt = `【当前基准北京时间】${benchTime}\n\n【待压缩对话】\n${transcript}`;
    const parsed = await this.completeJson(COMPRESS_SYSTEM_PROMPT, userPrompt, "memory_compress");
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error("MemoryLlm compressTurns returned non-object");
    }
    const o = parsed as Record<string, unknown>;
    const summary = typeof o.summary === "string" ? o.summary.trim() : "";
    if (!summary) {
      throw new Error("MemoryLlm compressTurns returned empty summary");
    }

    const tags = Array.isArray(o.tags)
      ? o.tags
          .filter((t): t is string => typeof t === "string")
          .map((t) => t.trim())
          .filter((t) => t.length >= 2 && !GENERIC_TAGS.has(t))
          .slice(0, 6)
      : [];

    const impRaw = Number(o.importance);
    const importance = Number.isFinite(impRaw)
      ? Math.min(100, Math.max(0, Math.round(impRaw)))
      : 55;

    const profileFacts: Array<{ category: string; fact_text: string; weight?: number }> = [];
    if (Array.isArray(o.profileFacts)) {
      for (const item of o.profileFacts.slice(0, 3)) {
        if (typeof item !== "object" || item === null) continue;
        const f = item as Record<string, unknown>;
        const text = typeof f.fact_text === "string" ? f.fact_text.trim().slice(0, 80) : "";
        if (!text) continue;
        const catRaw = typeof f.category === "string" ? f.category.trim() : "";
        const category = VALID_FACT_CATEGORIES.has(catRaw) ? catRaw : "偏好";
        const wRaw = Number(f.weight);
        const weight = Number.isFinite(wRaw) ? Math.min(85, Math.max(40, Math.round(wRaw))) : 65;
        profileFacts.push({ category, fact_text: text, weight });
      }
    }

    return { summary, tags, importance, profileFacts };
  }

  public async consolidateProfileFacts(
    facts: ProfileFactRow[],
    currentBeijingTime: string,
  ): Promise<ConsolidatedProfileFact[]> {
    const payload = JSON.stringify(
      {
        current_beijing_time: currentBeijingTime,
        facts: facts.map((f) => ({
          fact_id: f.fact_id,
          category: f.category,
          fact_text: f.fact_text,
          weight: f.weight,
          updated_at: f.updated_at,
        })),
      },
      null,
      2,
    );
    const parsed = await this.completeJson(CONSOLIDATE_SYSTEM_PROMPT, payload, "profile_consolidate");
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error("MemoryLlm consolidateProfileFacts returned non-object");
    }
    const rawFacts = (parsed as Record<string, unknown>).facts;
    if (!Array.isArray(rawFacts) || rawFacts.length === 0) {
      throw new Error("MemoryLlm consolidateProfileFacts returned empty facts");
    }
    const cleaned: ConsolidatedProfileFact[] = [];
    for (const item of rawFacts.slice(0, 18)) {
      if (typeof item !== "object" || item === null) continue;
      const f = item as Record<string, unknown>;
      const text = typeof f.fact_text === "string" ? f.fact_text.trim().slice(0, 80) : "";
      if (!text) continue;
      const catRaw = typeof f.category === "string" ? f.category.trim() : "";
      const category = VALID_FACT_CATEGORIES.has(catRaw) ? catRaw : "偏好";
      const wRaw = Number(f.weight);
      const weight = Number.isFinite(wRaw) ? Math.min(85, Math.max(40, Math.round(wRaw))) : 65;
      cleaned.push({ category, fact_text: text, weight });
    }
    if (cleaned.length === 0) {
      throw new Error("MemoryLlm consolidateProfileFacts produced zero valid facts");
    }
    return cleaned;
  }
}

export interface MemoryCompressorOptions {
  stateDb: StateDb;
  llmClient?: MemoryLlmClient;
  windowTurns?: number;            // 保留在活跃窗口内的轮数（默认 12 轮 = 24 条消息）
  compressThresholdTurns?: number; // 触发压缩阈值（默认 12 轮）
}

const CONSOLIDATE_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000; // 7 天
const CONSOLIDATE_MIN_FACTS = 14;
const CONSOLIDATE_MAX_TOTAL = 18;
const PINNED_WEIGHT_THRESHOLD = 90;
export const KV_LAST_PROFILE_CONSOLIDATE = "last_profile_consolidate_at";

/**
 * 滑动窗口异步压卡 + 每周长期画像整理：
 * - 当未归档 rp_turns 超过 12 轮（24 条），将滑出窗口的旧对话浓缩为 80-150 字结构化 rp_memory_cards；
 * - 增量合并更新 user_profile_facts；
 * - 每周自动去重合并并清理过期一次性近况，严格保护 weight >= 90 置顶事实；
 * - 绝不直接向量化原始流水账。
 */
export class MemoryCompressor {
  private readonly stateDb: StateDb;
  private readonly llmClient?: MemoryLlmClient;
  private readonly keepRows: number;
  private readonly thresholdRows: number;
  private running = false;
  private consolidating = false;

  constructor(options: MemoryCompressorOptions) {
    this.stateDb = options.stateDb;
    this.llmClient = options.llmClient;
    this.keepRows = (options.windowTurns ?? 12) * 2;
    this.thresholdRows = (options.compressThresholdTurns ?? 12) * 2;
  }

  public async compressIfNeeded(
    scope = "owner_private",
    nowMs = Date.now(),
    opts?: { force?: boolean },
  ): Promise<{ compressed: boolean; archivedCount: number; cardId?: number }> {
    if (this.running) {
      return { compressed: false, archivedCount: 0 };
    }
    const unarchived = this.stateDb.getUnarchivedRpTurns(scope);
    const force = Boolean(opts?.force);
    if (!force && unarchived.length <= this.thresholdRows) {
      return { compressed: false, archivedCount: 0 };
    }
    if (force && unarchived.length < 2) {
      return { compressed: false, archivedCount: 0 };
    }

    this.running = true;
    try {
      const overflowCount = force
        ? Math.max(2, unarchived.length - Math.min(this.keepRows, 8))
        : unarchived.length - this.keepRows;
      const toArchive = unarchived.slice(0, Math.max(2, overflowCount));
      const logicDate = toArchive[toArchive.length - 1].logic_date;

      let output: MemoryCompressionOutput;
      if (this.llmClient) {
        try {
          output = await this.llmClient.compressTurns(toArchive, nowMs);
        } catch {
          output = this.fallbackSummary(toArchive);
        }
      } else {
        output = this.fallbackSummary(toArchive);
      }

      const summary = output.summary.trim().slice(0, 180) || this.fallbackSummary(toArchive).summary;
      const cardId = this.stateDb.insertMemoryCard({
        logic_date: logicDate,
        summary,
        tags: output.tags ?? [],
        importance: output.importance ?? 60,
        created_at: new Date(nowMs).toISOString(),
      });

      for (const fact of output.profileFacts ?? []) {
        if (fact.fact_text.trim()) {
          this.stateDb.upsertProfileFact({
            category: fact.category || "偏好",
            fact_text: fact.fact_text.trim(),
            weight: fact.weight ?? 60,
            updated_at: new Date(nowMs).toISOString(),
          });
        }
      }

      const archivedCount = this.stateDb.markRpTurnsArchived(toArchive.map((t) => t.turn_id));
      return { compressed: true, archivedCount, cardId };
    } finally {
      this.running = false;
    }
  }

  /**
   * 每周自动整理长期画像（合并去重 + 清理过期一次性近况）：
   * - 距上次 >= 7 天（或从未整理）且当前画像总数 >= 14 时触发；
   * - 绝对保护 weight >= 90 的置顶核心事实不被删除或修改；
   * - LLM 调用或解析失败时完全不改动原表。
   */
  public async consolidateProfileFactsIfNeeded(
    nowMs = Date.now(),
    opts?: { force?: boolean },
  ): Promise<{ consolidated: boolean; beforeCount: number; afterCount: number }> {
    if (this.consolidating || !this.llmClient?.consolidateProfileFacts) {
      return { consolidated: false, beforeCount: 0, afterCount: 0 };
    }

    const allFacts = this.stateDb.listProfileFacts(200);
    const beforeCount = allFacts.length;
    if (beforeCount === 0) {
      return { consolidated: false, beforeCount: 0, afterCount: 0 };
    }

    if (!opts?.force) {
      if (beforeCount < CONSOLIDATE_MIN_FACTS) {
        return { consolidated: false, beforeCount, afterCount: beforeCount };
      }
      const lastRaw = this.stateDb.getKv(KV_LAST_PROFILE_CONSOLIDATE);
      if (lastRaw) {
        const lastMs = Date.parse(lastRaw);
        if (Number.isFinite(lastMs) && nowMs - lastMs < CONSOLIDATE_INTERVAL_MS) {
          return { consolidated: false, beforeCount, afterCount: beforeCount };
        }
      }
    }

    this.consolidating = true;
    try {
      const pinned = allFacts.filter((f) => f.weight >= PINNED_WEIGHT_THRESHOLD);
      const pinnedTexts = new Set(pinned.map((f) => f.fact_text.trim().toLowerCase()));

      let result: ConsolidatedProfileFact[];
      try {
        result = await this.llmClient.consolidateProfileFacts(allFacts, formatBeijingFull(nowMs));
      } catch {
        return { consolidated: false, beforeCount, afterCount: beforeCount };
      }

      if (!Array.isArray(result) || result.length === 0) {
        return { consolidated: false, beforeCount, afterCount: beforeCount };
      }

      const maxNonPinned = Math.max(0, CONSOLIDATE_MAX_TOTAL - pinned.length);
      const dedupNonPinned: Array<{ category: string; fact_text: string; weight: number }> = [];
      const seen = new Set<string>(pinnedTexts);

      for (const item of result) {
        if (dedupNonPinned.length >= maxNonPinned) break;
        const text = typeof item.fact_text === "string" ? item.fact_text.trim().slice(0, 80) : "";
        if (!text) continue;
        const norm = text.toLowerCase();
        if (seen.has(norm)) continue;
        seen.add(norm);
        const cat = typeof item.category === "string" && item.category.trim() ? item.category.trim() : "偏好";
        const wRaw = Number(item.weight);
        const weight = Number.isFinite(wRaw) ? Math.min(89, Math.max(30, Math.round(wRaw))) : 65;
        dedupNonPinned.push({ category: cat, fact_text: text, weight });
      }

      // 校验有效输出非空（若存在非置顶项且返回全空，避免误清空）
      if (dedupNonPinned.length === 0 && pinned.length === 0) {
        return { consolidated: false, beforeCount, afterCount: beforeCount };
      }

      const nowIso = new Date(nowMs).toISOString();
      this.stateDb.replaceNonPinnedProfileFacts(dedupNonPinned, nowIso);
      this.stateDb.setKv(KV_LAST_PROFILE_CONSOLIDATE, nowIso);

      const afterCount = this.stateDb.listProfileFacts(200).length;
      return { consolidated: true, beforeCount, afterCount };
    } finally {
      this.consolidating = false;
    }
  }

  private fallbackSummary(turns: RpTurnRow[]): MemoryCompressionOutput {
    const userSnippets = turns
      .filter((t) => t.role === "user")
      .map((t) => t.content.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .slice(0, 4);
    const joined = userSnippets.join("；");
    const summary = `与对方聊了关于${joined.slice(0, 100)}的日常互动，彼此陪伴聊得很自然。`;
    return {
      summary,
      tags: ["日常对话"],
      importance: 55,
      profileFacts: [],
    };
  }
}
