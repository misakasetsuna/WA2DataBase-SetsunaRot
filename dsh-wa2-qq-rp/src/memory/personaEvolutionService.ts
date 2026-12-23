import type { PersonaEvolutionNoteRow, PromptTraceInput, StateDb } from "../db/stateDb.js";
import { HARUKI_FORBIDDEN_RE } from "../output/postCheck.js";
import { formatBeijingFull } from "../utils/time.js";

export const KV_LAST_PERSONA_EVOLUTION = "last_persona_evolution_at";
const EVOLUTION_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000; // 7 天
const EVOLUTION_MIN_USER_TURNS_7D = 15;
export const MAX_ACTIVE_EVOLUTION_NOTES = 15;
const EVOLUTION_MAX_NOTE_CHARS = 45;

export const VALID_EVOLUTION_CATEGORIES = new Set([
  "语气默契",
  "共同梗",
  "相处偏好",
  "避雷点",
]);

export const PERSONA_EVOLUTION_SYSTEM_PROMPT = `你是小木曾雪菜 QQ 私聊的「相处默契复盘整理器」。
请根据近 7 天的事件卡、私聊对话抽样以及当前已有默契条目，提炼或合并双方长期相处中自然形成的默契，仅输出严格 JSON（不要输出任何额外文字）：
{
  "notes": [
    {
      "category": "语气默契" | "共同梗" | "相处偏好" | "避雷点",
      "content": string,   // 单条严格 <= 45 字，简洁自然，直接可注入人设参考
      "confidence": number // 50-95 整数
    }
  ]
}
【铁律】
1. 只提炼「相处语气分寸、对方喜好/雷点、新产生的共同梗与默契」；
2. 严禁提炼一次性日程、流水账、天气、某天吃了什么等短期琐事；
3. 严禁引入 AI 客服腔、讨好/夸张彩虹屁，严禁出现“春希/春希君/春希くん/北原”；
4. 合并语义重复项，输出的非置顶建议与已有置顶条目加起来活跃总数不超过 15 条；
5. 标记为 pinned=true 的条目是用户锁定的核心默契，绝不改写或重复输出；
6. 【绝对日期铁律】默契是跨月稳定习惯，严禁出现“今天/明天/昨天/最近这周/下周”等任何相对时间词；若确需提及日期请结合 current_beijing_time 写绝对日期。`;

export interface EvolutionLlmCandidate {
  category: string;
  content: string;
  confidence?: number;
}

export interface PersonaEvolutionLlmClient {
  evolveNotes(userPrompt: string): Promise<EvolutionLlmCandidate[]>;
}

export interface OpenAiCompatEvolutionLlmOptions {
  baseUrl: string;
  apiKey?: string;
  apiKeyEnv?: string;
  model: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  onPromptTrace?: (trace: PromptTraceInput) => void;
}

function stripJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const m = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return m ? m[1].trim() : trimmed;
}

export class OpenAiCompatEvolutionLlmClient implements PersonaEvolutionLlmClient {
  private readonly options: OpenAiCompatEvolutionLlmOptions;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OpenAiCompatEvolutionLlmOptions) {
    this.options = options;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private resolveApiKey(): string {
    return (
      this.options.apiKey?.trim() ||
      (this.options.apiKeyEnv ? (process.env[this.options.apiKeyEnv] ?? "").trim() : "")
    );
  }

  public async evolveNotes(userPrompt: string): Promise<EvolutionLlmCandidate[]> {
    const apiKey = this.resolveApiKey();
    if (!apiKey) {
      throw new Error(
        `PersonaEvolution API key missing (env: ${this.options.apiKeyEnv ?? "DEEPSEEK_API_KEY"})`,
      );
    }
    const t0 = performance.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? 15_000);
    try {
      const url = `${this.options.baseUrl.replace(/\/+$/, "")}/chat/completions`;
      const res = await this.fetchImpl(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: this.options.model,
          temperature: 0.2,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: PERSONA_EVOLUTION_SYSTEM_PROMPT },
            { role: "user", content: userPrompt },
          ],
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`PersonaEvolution HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const rawText = data.choices?.[0]?.message?.content ?? "{}";
      this.options.onPromptTrace?.({
        channel: "router",
        task_type: "persona_evolution",
        scope: "owner_private",
        model: this.options.model,
        system_prompt: PERSONA_EVOLUTION_SYSTEM_PROMPT,
        user_prompt: userPrompt,
        response_text: rawText,
        duration_ms: Math.round(performance.now() - t0),
        ok: true,
      });
      const parsed = JSON.parse(stripJsonFence(rawText)) as { notes?: unknown };
      if (!parsed || !Array.isArray(parsed.notes)) {
        throw new Error("PersonaEvolution returned invalid notes array");
      }
      const out: EvolutionLlmCandidate[] = [];
      for (const item of parsed.notes) {
        if (typeof item !== "object" || item === null) continue;
        const o = item as Record<string, unknown>;
        const content =
          typeof o.content === "string"
            ? o.content.replace(/\s+/g, " ").trim().slice(0, EVOLUTION_MAX_NOTE_CHARS)
            : "";
        if (!content) continue;
        // 严禁引入“春希/北原”
        if (HARUKI_FORBIDDEN_RE.test(content)) continue;
        const catRaw = typeof o.category === "string" ? o.category.trim() : "";
        const category = VALID_EVOLUTION_CATEGORIES.has(catRaw) ? catRaw : "相处偏好";
        const confRaw = Number(o.confidence);
        const confidence = Number.isFinite(confRaw)
          ? Math.min(95, Math.max(50, Math.round(confRaw)))
          : 75;
        out.push({ category, content, confidence });
      }
      return out;
    } catch (err) {
      this.options.onPromptTrace?.({
        channel: "router",
        task_type: "persona_evolution",
        scope: "owner_private",
        model: this.options.model,
        system_prompt: PERSONA_EVOLUTION_SYSTEM_PROMPT,
        user_prompt: userPrompt,
        response_text: "",
        duration_ms: Math.round(performance.now() - t0),
        ok: false,
        error_text: err instanceof Error ? err.message : String(err),
      });
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}

export interface PersonaEvolutionServiceOptions {
  stateDb: StateDb;
  llmClient: PersonaEvolutionLlmClient;
  enabled?: boolean;
  mode?: "auto" | "review";
  now?: () => number;
}

export interface EvolutionRunResult {
  evolved: boolean;
  reason?: string;
  added: number;
  updated: number;
  max_active: number;
  items: PersonaEvolutionNoteRow[];
}

/**
 * 雪菜「相处默契自进化层」服务：
 * - 永不修改底层主设定 STATIC_PERSONA_OWNER_PRIVATE；
 * - 100% 仅限 owner_private；
 * - 生效默契硬封顶 <= 6 条，pinned=1 条目绝不被自动删改；
 * - 任何 LLM 或解析异常静默回退，原表 100% 无损。
 */
export class PersonaEvolutionService {
  private readonly stateDb: StateDb;
  private readonly llmClient: PersonaEvolutionLlmClient;
  private enabled: boolean;
  private mode: "auto" | "review";
  private readonly now: () => number;
  private running = false;

  constructor(options: PersonaEvolutionServiceOptions) {
    this.stateDb = options.stateDb;
    this.llmClient = options.llmClient;
    this.enabled = options.enabled ?? true;
    this.mode = options.mode ?? "auto";
    this.now = options.now ?? (() => Date.now());
  }

  public updateSettings(cfg: { enabled?: boolean; mode?: "auto" | "review" }): void {
    if (cfg.enabled !== undefined) this.enabled = cfg.enabled;
    if (cfg.mode === "auto" || cfg.mode === "review") this.mode = cfg.mode;
  }

  public getStatus(): {
    enabled: boolean;
    mode: "auto" | "review";
    max_active: number;
    last_evolved_at: string | null;
    items: PersonaEvolutionNoteRow[];
  } {
    return {
      enabled: this.enabled,
      mode: this.mode,
      max_active: MAX_ACTIVE_EVOLUTION_NOTES,
      last_evolved_at: this.stateDb.getKv(KV_LAST_PERSONA_EVOLUTION) ?? null,
      items: this.stateDb.listEvolutionNotes(),
    };
  }

  public async evolveIfNeeded(nowMs = this.now()): Promise<EvolutionRunResult> {
    if (!this.enabled) {
      return {
        evolved: false,
        reason: "disabled",
        added: 0,
        updated: 0,
        max_active: MAX_ACTIVE_EVOLUTION_NOTES,
        items: this.stateDb.listEvolutionNotes(),
      };
    }
    if (this.running) {
      return {
        evolved: false,
        reason: "already_running",
        added: 0,
        updated: 0,
        max_active: MAX_ACTIVE_EVOLUTION_NOTES,
        items: this.stateDb.listEvolutionNotes(),
      };
    }

    const lastRaw = this.stateDb.getKv(KV_LAST_PERSONA_EVOLUTION);
    if (lastRaw) {
      const lastMs = Date.parse(lastRaw);
      if (Number.isFinite(lastMs) && nowMs - lastMs < EVOLUTION_INTERVAL_MS) {
        return {
          evolved: false,
          reason: "cooldown_7d",
          added: 0,
          updated: 0,
          max_active: MAX_ACTIVE_EVOLUTION_NOTES,
          items: this.stateDb.listEvolutionNotes(),
        };
      }
    }

    const sinceIso = new Date(nowMs - EVOLUTION_INTERVAL_MS).toISOString();
    const userTurns7d = this.stateDb.countUserTurnsSince("owner_private", sinceIso);
    if (userTurns7d < EVOLUTION_MIN_USER_TURNS_7D) {
      return {
        evolved: false,
        reason: `turns_below_min(${userTurns7d}<${EVOLUTION_MIN_USER_TURNS_7D})`,
        added: 0,
        updated: 0,
        max_active: MAX_ACTIVE_EVOLUTION_NOTES,
        items: this.stateDb.listEvolutionNotes(),
      };
    }

    return this.runEvolution(nowMs);
  }

  public async evolveNow(nowMs = this.now()): Promise<EvolutionRunResult> {
    if (this.running) {
      return {
        evolved: false,
        reason: "already_running",
        added: 0,
        updated: 0,
        max_active: MAX_ACTIVE_EVOLUTION_NOTES,
        items: this.stateDb.listEvolutionNotes(),
      };
    }
    return this.runEvolution(nowMs);
  }

  private async runEvolution(nowMs: number): Promise<EvolutionRunResult> {
    this.running = true;
    try {
      const sinceIso = new Date(nowMs - EVOLUTION_INTERVAL_MS).toISOString();
      const recentCards = this.stateDb.getMemoryCardsSince(sinceIso, 15);
      const recentTurns = this.stateDb.getRecentRpTurns("owner_private", 40);
      const existingNotes = this.stateDb.listEvolutionNotes();

      const payload = JSON.stringify(
        {
          current_beijing_time: formatBeijingFull(nowMs),
          existing_notes: existingNotes.map((n) => ({
            note_id: n.note_id,
            category: n.category,
            content: n.content,
            status: n.status,
            pinned: n.pinned === 1,
            confidence: n.confidence,
          })),
          recent_memory_cards: recentCards.map((c) => ({
            date: c.logic_date,
            summary: c.summary,
          })),
          recent_owner_private_turns: recentTurns.map((t) => ({
            role: t.role === "assistant" ? "雪菜" : "对方",
            content: t.content.slice(0, 140),
          })),
        },
        null,
        2,
      );

      let candidates: EvolutionLlmCandidate[];
      try {
        candidates = await this.llmClient.evolveNotes(payload);
      } catch {
        return {
          evolved: false,
          reason: "llm_error",
          added: 0,
          updated: 0,
          max_active: MAX_ACTIVE_EVOLUTION_NOTES,
          items: this.stateDb.listEvolutionNotes(),
        };
      }

      // 二次过滤春希/北原与空内容
      const sanitized = candidates
        .filter((c) => c.content && !HARUKI_FORBIDDEN_RE.test(c.content))
        .map((c) => ({
          category: VALID_EVOLUTION_CATEGORIES.has(c.category) ? c.category : "相处偏好",
          content: c.content.trim().slice(0, EVOLUTION_MAX_NOTE_CHARS),
          confidence: c.confidence ?? 75,
        }));

      if (sanitized.length === 0) {
        return {
          evolved: false,
          reason: "empty_output",
          added: 0,
          updated: 0,
          max_active: MAX_ACTIVE_EVOLUTION_NOTES,
          items: this.stateDb.listEvolutionNotes(),
        };
      }

      const nowIso = new Date(nowMs).toISOString();
      const applied = this.stateDb.applyEvolutionUpdates({
        mode: this.mode,
        notes: sanitized,
        nowIso,
        maxActive: MAX_ACTIVE_EVOLUTION_NOTES,
      });
      this.stateDb.setKv(KV_LAST_PERSONA_EVOLUTION, nowIso);

      return {
        evolved: true,
        added: applied.added,
        updated: applied.updated,
        max_active: MAX_ACTIVE_EVOLUTION_NOTES,
        items: this.stateDb.listEvolutionNotes(),
      };
    } finally {
      this.running = false;
    }
  }
}
