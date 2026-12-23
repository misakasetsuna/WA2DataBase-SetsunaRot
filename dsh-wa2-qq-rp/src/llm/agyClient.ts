import { spawn } from "node:child_process";
import fs from "node:fs";
import type { PromptTraceInput, StateDb } from "../db/stateDb.js";
import { formatBeijingShort, formatGapDuration } from "../utils/time.js";

export interface AgyGenerateRequest {
  prompt: string;
  deltaPrompt?: string;
  model?: string;
  topicShifted?: boolean;
  allowSessionReuse?: boolean;
  nowMs?: number;
  traceMeta?: {
    taskType?: string;
    scope?: string;
  };
}

export interface AgyGenerateResult {
  text: string;
  model: string;
  usedResume: boolean;
  sessionId: string | null;
  usedFallback: boolean;
  fallbackReason?: string;
  ownerAlert?: string;
  durationMs: number;
}

export interface FallbackLlmClient {
  completeText(prompt: string, meta?: { taskType?: string; scope?: string }): Promise<string>;
}

export interface AgyCliExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type AgyCliRunner = (args: string[], cwd: string) => Promise<AgyCliExecResult>;

export interface AgyUsageQuotaItem {
  modelGroup: string;
  windowLabel: string;
  remainingPercent: number;
  resetAtUtc: string | null;
  resetAtBeijing: string | null;
  resetCountdown: string | null;
}

export interface AgyModelItem {
  id: string;
  label: string;
}

export const DEFAULT_AGY_MODELS: AgyModelItem[] = [
  { id: "gemini-4-neon-medium", label: "Gemini Neon (Medium)" },
  { id: "gemini-4-neon-low", label: "Gemini Neon (Low)" },
  { id: "gemini-4-neon-high", label: "Gemini Neon (High)" },
  { id: "gemini-4-hydrogen-medium", label: "Gemini Hydrogen (Medium)" },
  { id: "gemini-4-hydrogen-low", label: "Gemini Hydrogen (Low)" },
  { id: "gemini-4-hydrogen-high", label: "Gemini Hydrogen (High)" },
];

export const SAFE_AGY_MODEL_ID_RE = /^[a-zA-Z0-9._:/-]{2,80}$/;

/**
 * 解析 `agy models` 制表符输出（每行 `<model_id>\t<display_label>`），自动忽略提示行与空行。
 */
export function parseAgyModelsOutput(rawOutput: string): AgyModelItem[] {
  const seen = new Set<string>();
  const out: AgyModelItem[] = [];
  for (const rawLine of rawOutput.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !line.includes("\t")) continue;
    const cols = line.split("\t").map((c) => c.trim());
    const id = cols[0] ?? "";
    const label = cols[1] ?? "";
    if (!id || !SAFE_AGY_MODEL_ID_RE.test(id)) continue;
    if (/^(model|id|name)$/i.test(id)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, label: label || id });
  }
  return out;
}

export interface AgyUsageReport {
  ok: boolean;
  remainingPercent: number | null;
  lowQuotaWarning: string | null;
  quotas: AgyUsageQuotaItem[];
  rawOutput: string;
}

/**
 * 解析真实 `agy usage` 制表符输出为结构化额度数组：
 * 示例行：`Gemini Models\tFive Hour Limit Remaining\t50%\t2026-12-14T12:13:20Z`
 */
export function parseAgyUsageQuotas(rawOutput: string, nowMs = Date.now()): AgyUsageQuotaItem[] {
  const items: AgyUsageQuotaItem[] = [];
  for (const rawLine of rawOutput.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const cols = line.split("\t").map((c) => c.trim());
    if (cols.length < 3) continue;
    const pctMatch = cols[2].match(/(\d+(?:\.\d+)?)\s*%/);
    if (!pctMatch) continue;
    const remainingPercent = Number(pctMatch[1]);
    const resetAtUtc = cols[3] && !Number.isNaN(Date.parse(cols[3])) ? cols[3] : null;
    let resetAtBeijing: string | null = null;
    let resetCountdown: string | null = null;
    if (resetAtUtc) {
      const targetMs = Date.parse(resetAtUtc);
      resetAtBeijing = `${formatBeijingShort(targetMs).replace(/^\[|\]$/g, "")} 北京时间`;
      const diffMs = targetMs - nowMs;
      resetCountdown = diffMs > 0 ? `${formatGapDuration(diffMs)}后重置` : "即将重置";
    }
    items.push({
      modelGroup: cols[0],
      windowLabel: cols[1],
      remainingPercent,
      resetAtUtc,
      resetAtBeijing,
      resetCountdown,
    });
  }
  return items;
}

export type PrimaryLlmProvider = "agy_cli" | "openai_compat";

export interface AgyClientOptions {
  mode: "mock" | "cli";
  provider?: PrimaryLlmProvider;
  apiBaseUrl?: string;
  apiKeyEnv?: string;
  model: string;
  emptyCwd: string;
  stateDb: StateDb;
  sessionReuseEnabled?: boolean;
  maxReuseGapMs?: number;   // 默认 360 分钟
  maxReuseTurns?: number;   // 默认 25 轮
  printTimeoutSec?: number; // 默认 60s
  lowQuotaAlertPercent?: number; // 默认 10%
  fallbackClient?: FallbackLlmClient;
  mockResponder?: (req: AgyGenerateRequest & { usedResume: boolean; sessionId: string | null }) => Promise<{
    ok: boolean;
    text?: string;
    sessionId?: string;
    error?: string;
  }>;
  cliRunner?: AgyCliRunner;
  fetchImpl?: typeof fetch;
  onPromptTrace?: (trace: PromptTraceInput) => void;
}

const KV_SESSION_ID = "active_agy_session_id";
const KV_SESSION_TURNS = "active_agy_session_turns";
const KV_LAST_REPLY_MS = "active_agy_last_reply_ms";
const KV_LAST_DIRTY = "active_agy_last_turn_dirty"; // 去名改写或降级后下一轮强制 Rollover
const KV_ALERT_PREFIX = "agy_alert_last_ms:";

const ONE_HOUR_MS = 60 * 60 * 1000;
const MODELS_CACHE_TTL_MS = 10 * 60 * 1000;
const MODELS_CLI_TIMEOUT_MS = 20_000;
const MODELS_HTTP_TIMEOUT_MS = 10_000;

function defaultCliRunner(args: string[], cwd: string): Promise<AgyCliExecResult> {
  return new Promise((resolve) => {
    const child = spawn("agy", args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      stdout += String(d);
    });
    child.stderr.on("data", (d) => {
      stderr += String(d);
    });
    child.on("error", (err) => {
      resolve({ exitCode: 127, stdout, stderr: err.message });
    });
    child.on("close", (code) => {
      resolve({ exitCode: code ?? 1, stdout, stderr });
    });
  });
}

/**
 * 构造 agy CLI 参数（严禁包含 --effort 与 --dangerously-skip-permissions）。
 */
export function buildAgyCliArgs(params: {
  prompt: string;
  model: string;
  resumeSessionId?: string | null;
  printTimeoutSec: number;
}): string[] {
  const args: string[] = [];
  if (params.resumeSessionId) {
    args.push("--resume", params.resumeSessionId);
  }
  args.push(
    "-p",
    params.prompt,
    "--model",
    params.model,
    "--disable-slash-commands",
    "--output-format",
    "json",
    "--print-timeout",
    `${params.printTimeoutSec}s`,
  );
  return args;
}

/**
 * AgyClient：
 * - 支持 mock 与 cli 双模式；
 * - 短周期会话复用状态机（gap<=30min && turns<=10 && !topic_shifted && 上轮未改写/未降级）；
 * - 故障自动降级 DeepSeek（兜底 B）+ 重置 session_id + 同类报错 1 小时限频告警；
 * - checkAgyUsage() 解析 agy usage 并在 <10% 预警。
 */
export class AgyClient {
  private readonly options: AgyClientOptions;
  private provider: PrimaryLlmProvider;
  private apiBaseUrl: string;
  private apiKeyEnv: string;
  private defaultModel: string;
  private sessionReuseEnabled: boolean;
  private maxReuseGapMs: number;
  private maxReuseTurns: number;
  private printTimeoutSec: number;
  private lowQuotaAlertPercent: number;
  private readonly cliRunner: AgyCliRunner;
  private readonly fetchImpl: typeof fetch;
  private readonly onPromptTrace?: (trace: PromptTraceInput) => void;
  private modelsCache: {
    provider: PrimaryLlmProvider;
    baseUrl: string;
    models: AgyModelItem[];
    fetchedAtMs: number;
    fallback: boolean;
  } | null = null;

  constructor(options: AgyClientOptions) {
    this.options = options;
    this.provider = options.provider === "openai_compat" ? "openai_compat" : "agy_cli";
    this.apiBaseUrl = (options.apiBaseUrl ?? "").trim().replace(/\/+$/, "");
    this.apiKeyEnv = (options.apiKeyEnv ?? "PRIMARY_LLM_API_KEY").trim() || "PRIMARY_LLM_API_KEY";
    this.defaultModel = options.model;
    this.sessionReuseEnabled = options.sessionReuseEnabled ?? true;
    this.maxReuseGapMs = options.maxReuseGapMs ?? 360 * 60 * 1000;
    this.maxReuseTurns = options.maxReuseTurns ?? 25;
    this.printTimeoutSec = options.printTimeoutSec ?? 60;
    this.lowQuotaAlertPercent = options.lowQuotaAlertPercent ?? 10;
    this.cliRunner = options.cliRunner ?? defaultCliRunner;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.onPromptTrace = options.onPromptTrace;
  }

  private emitPromptTrace(trace: PromptTraceInput): void {
    if (!this.onPromptTrace) return;
    try {
      this.onPromptTrace(trace);
    } catch {
      // 埋点异常静默吞掉，绝不影响主流程
    }
  }

  public getProvider(): PrimaryLlmProvider {
    return this.provider;
  }

  public updateReuseConfig(cfg: {
    provider?: PrimaryLlmProvider;
    apiBaseUrl?: string;
    apiKeyEnv?: string;
    model?: string;
    sessionReuseEnabled?: boolean;
    maxReuseGapMs?: number;
    maxReuseTurns?: number;
    printTimeoutSec?: number;
    lowQuotaAlertPercent?: number;
  }): void {
    let providerChanged = false;
    if (cfg.provider !== undefined && (cfg.provider === "agy_cli" || cfg.provider === "openai_compat")) {
      if (this.provider !== cfg.provider) providerChanged = true;
      this.provider = cfg.provider;
    }
    if (cfg.apiBaseUrl !== undefined) {
      const nextUrl = cfg.apiBaseUrl.trim().replace(/\/+$/, "");
      if (this.apiBaseUrl !== nextUrl) providerChanged = true;
      this.apiBaseUrl = nextUrl;
    }
    if (cfg.apiKeyEnv !== undefined && cfg.apiKeyEnv.trim()) {
      this.apiKeyEnv = cfg.apiKeyEnv.trim();
    }
    if (cfg.model !== undefined && cfg.model.trim()) {
      this.defaultModel = cfg.model.trim();
    }
    if (providerChanged) {
      this.modelsCache = null;
    }
    if (cfg.sessionReuseEnabled !== undefined) {
      this.sessionReuseEnabled = cfg.sessionReuseEnabled;
    }
    if (cfg.maxReuseGapMs !== undefined && Number.isFinite(cfg.maxReuseGapMs)) {
      this.maxReuseGapMs = Math.max(60_000, cfg.maxReuseGapMs);
    }
    if (cfg.maxReuseTurns !== undefined && Number.isFinite(cfg.maxReuseTurns)) {
      this.maxReuseTurns = Math.min(200, Math.max(5, Math.round(cfg.maxReuseTurns)));
    }
    if (cfg.printTimeoutSec !== undefined && Number.isFinite(cfg.printTimeoutSec)) {
      this.printTimeoutSec = Math.min(120, Math.max(30, Math.round(cfg.printTimeoutSec)));
    }
    if (cfg.lowQuotaAlertPercent !== undefined && Number.isFinite(cfg.lowQuotaAlertPercent)) {
      this.lowQuotaAlertPercent = Math.min(50, Math.max(1, Math.round(cfg.lowQuotaAlertPercent)));
    }
  }

  public getSessionState(): {
    sessionId: string | null;
    turns: number;
    lastReplyMs: number;
    lastDirty: boolean;
    maxReuseGapMs: number;
    maxReuseTurns: number;
    sessionReuseEnabled: boolean;
  } {
    const db = this.options.stateDb;
    return {
      sessionId: db.getKv(KV_SESSION_ID) ?? null,
      turns: Number(db.getKv(KV_SESSION_TURNS) ?? "0"),
      lastReplyMs: Number(db.getKv(KV_LAST_REPLY_MS) ?? "0"),
      lastDirty: db.getKv(KV_LAST_DIRTY) === "1",
      maxReuseGapMs: this.maxReuseGapMs,
      maxReuseTurns: this.maxReuseTurns,
      sessionReuseEnabled: this.sessionReuseEnabled,
    };
  }

  /**
   * 当上轮触发“春希”去名改写或降级时，标记脏状态，下一轮自动 Rollover 开干净新会话。
   */
  public markLastTurnDirty(): void {
    this.options.stateDb.setKv(KV_LAST_DIRTY, "1");
  }

  public resetSession(): void {
    this.options.stateDb.deleteKv(KV_SESSION_ID);
    this.options.stateDb.setKv(KV_SESSION_TURNS, "0");
    this.options.stateDb.setKv(KV_LAST_DIRTY, "0");
  }

  /**
   * 长周期连续会话判定（Step 4D）：
   * 取消“普通小切话题就强切会话”；仅当以下情况之一发生时才 Rollover：
   * 1) sessionReuseEnabled == false
   * 2) 超过 maxReuseGapMs（默认 360 分钟 / 6 小时）
   * 3) 同会话聊满 maxReuseTurns（默认 25 轮）
   * 4) 上一轮触发去名改写或报错降级（lastDirty）或被日记/手动重置
   */
  public shouldReuseSession(nowMs: number, _topicShifted = false): {
    reuse: boolean;
    sessionId: string | null;
    turns: number;
    hitTurnLimit: boolean;
  } {
    if (!this.sessionReuseEnabled) {
      return { reuse: false, sessionId: null, turns: 0, hitTurnLimit: false };
    }
    const db = this.options.stateDb;
    const sessionId = db.getKv(KV_SESSION_ID) ?? null;
    const turns = Number(db.getKv(KV_SESSION_TURNS) ?? "0");
    const lastReplyMs = Number(db.getKv(KV_LAST_REPLY_MS) ?? "0");
    const lastDirty = db.getKv(KV_LAST_DIRTY) === "1";

    if (!sessionId || lastDirty) {
      return { reuse: false, sessionId: null, turns: 0, hitTurnLimit: false };
    }
    if (turns >= this.maxReuseTurns) {
      return { reuse: false, sessionId: null, turns, hitTurnLimit: true };
    }
    if (lastReplyMs <= 0 || nowMs - lastReplyMs > this.maxReuseGapMs) {
      return { reuse: false, sessionId: null, turns, hitTurnLimit: false };
    }
    return { reuse: true, sessionId, turns, hitTurnLimit: false };
  }

  public async generate(req: AgyGenerateRequest): Promise<AgyGenerateResult> {
    const startMs = performance.now();
    const nowMs = req.nowMs ?? Date.now();
    const model = req.model ?? this.defaultModel;
    const isOpenAiCompat = this.provider === "openai_compat";
    const allowReuse = !isOpenAiCompat && req.allowSessionReuse !== false;

    const reuseCheck = allowReuse
      ? this.shouldReuseSession(nowMs, Boolean(req.topicShifted))
      : { reuse: false, sessionId: null, turns: 0 };

    const usedResume = !isOpenAiCompat && reuseCheck.reuse && Boolean(req.deltaPrompt);
    const activePrompt = usedResume ? req.deltaPrompt! : req.prompt;

    try {
      let rawText = "";
      let returnedSessionId: string | null = usedResume ? reuseCheck.sessionId : null;

      if (isOpenAiCompat) {
        // 自定义 OpenAI 兼容主大脑：无状态 HTTP API，始终发送完整 req.prompt
        const baseUrl = this.apiBaseUrl.trim().replace(/\/+$/, "");
        const apiKey = this.apiKeyEnv ? (process.env[this.apiKeyEnv] ?? "").trim() : "";
        if (!baseUrl) {
          throw new Error("primary_api_base_url_missing");
        }
        if (!apiKey) {
          throw new Error(`primary_api_key_missing:${this.apiKeyEnv}`);
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.printTimeoutSec * 1000);
        try {
          const res = await this.fetchImpl(`${baseUrl}/chat/completions`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
              model,
              messages: [{ role: "user", content: req.prompt }],
            }),
            signal: controller.signal,
          });
          if (!res.ok) {
            const errBody = await res.text().catch(() => "");
            throw new Error(`primary_http_${res.status}: ${errBody.slice(0, 160)}`);
          }
          const data = (await res.json()) as {
            choices?: Array<{
              message?: {
                content?: string | Array<{ type?: string; text?: string }>;
              };
            }>;
          };
          const content = data.choices?.[0]?.message?.content;
          if (typeof content === "string") {
            rawText = content.trim();
          } else if (Array.isArray(content)) {
            rawText = content
              .map((part) => (typeof part?.text === "string" ? part.text : ""))
              .join("")
              .trim();
          }
          if (!rawText) {
            throw new Error("primary_openai_empty_output");
          }
        } finally {
          clearTimeout(timer);
        }
      } else if (this.options.mode === "mock") {
        if (!this.options.mockResponder) {
          rawText = "嗯……我在听呢，今天过得怎么样呀？";
          returnedSessionId = returnedSessionId ?? `mock_sess_${nowMs}`;
        } else {
          const mockRes = await this.options.mockResponder({
            ...req,
            usedResume,
            sessionId: reuseCheck.sessionId,
          });
          if (!mockRes.ok || !mockRes.text?.trim()) {
            throw new Error(mockRes.error || "Mock agy returned ERROR/empty");
          }
          rawText = mockRes.text.trim();
          returnedSessionId = mockRes.sessionId ?? returnedSessionId ?? `mock_sess_${nowMs}`;
        }
      } else {
        if (!fs.existsSync(this.options.emptyCwd)) {
          fs.mkdirSync(this.options.emptyCwd, { recursive: true });
        }
        const args = buildAgyCliArgs({
          prompt: activePrompt,
          model,
          resumeSessionId: usedResume ? reuseCheck.sessionId : null,
          printTimeoutSec: this.printTimeoutSec,
        });
        const execRes = await this.cliRunner(args, this.options.emptyCwd);
        if (execRes.exitCode !== 0) {
          throw new Error(
            `agy_exit_${execRes.exitCode}: ${execRes.stderr.trim() || execRes.stdout.trim() || "non-zero exit"}`,
          );
        }
        const parsed = this.parseAgyJsonOutput(execRes.stdout);
        if (!parsed.ok || !parsed.text) {
          throw new Error(parsed.error || "agy_json_error_or_empty");
        }
        rawText = parsed.text;
        returnedSessionId = parsed.sessionId ?? returnedSessionId;
      }

      if (allowReuse && returnedSessionId) {
        this.options.stateDb.setKv(KV_SESSION_ID, returnedSessionId);
        this.options.stateDb.setKv(
          KV_SESSION_TURNS,
          String(usedResume ? reuseCheck.turns + 1 : 1),
        );
        this.options.stateDb.setKv(KV_LAST_REPLY_MS, String(nowMs));
        this.options.stateDb.setKv(KV_LAST_DIRTY, "0");
      }

      const durationMs = performance.now() - startMs;
      const rawTaskType = req.traceMeta?.taskType;
      const resolvedTaskType =
        !rawTaskType || rawTaskType === "private_rp"
          ? usedResume
            ? "private_rp_delta"
            : "private_rp_full"
          : rawTaskType;
      this.emitPromptTrace({
        created_at: new Date(nowMs).toISOString(),
        channel: "primary",
        task_type: resolvedTaskType,
        scope: req.traceMeta?.scope ?? "",
        model,
        system_prompt: "",
        user_prompt: activePrompt,
        response_text: rawText,
        duration_ms: Math.round(durationMs),
        ok: true,
      });

      return {
        text: rawText,
        model,
        usedResume,
        sessionId: returnedSessionId,
        usedFallback: false,
        durationMs,
      };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      const primaryDurMs = Math.round(performance.now() - startMs);
      const rawTaskType = req.traceMeta?.taskType;
      const resolvedTaskType =
        !rawTaskType || rawTaskType === "private_rp"
          ? usedResume
            ? "private_rp_delta"
            : "private_rp_full"
          : rawTaskType;
      this.emitPromptTrace({
        created_at: new Date(nowMs).toISOString(),
        channel: "primary",
        task_type: resolvedTaskType,
        scope: req.traceMeta?.scope ?? "",
        model,
        system_prompt: "",
        user_prompt: activePrompt,
        response_text: "",
        duration_ms: primaryDurMs,
        ok: false,
        error_text: reason,
      });

      // 故障自动降级（兜底 B）：重置会话 + DeepSeek 顶替 + 1 小时同类限频告警
      this.resetSession();
      this.markLastTurnDirty();

      const ownerAlert = this.buildRateLimitedAlert(reason, nowMs);
      let fallbackText = "唔……刚才手机信号突然卡了一下，你再说一遍好不好？";
      if (this.options.fallbackClient) {
        try {
          const fb = await this.options.fallbackClient.completeText(req.prompt, {
            taskType: "fallback",
            scope: req.traceMeta?.scope,
          });
          if (fb.trim()) fallbackText = fb.trim();
        } catch {
          // 保留最终安全兜底文案
        }
      }

      return {
        text: fallbackText,
        model: "deepseek-fallback",
        usedResume: false,
        sessionId: null,
        usedFallback: true,
        fallbackReason: reason,
        ownerAlert,
        durationMs: performance.now() - startMs,
      };
    }
  }

  /**
   * 解析 `agy usage` 输出并在剩余额度 < lowQuotaAlertPercent 时预警。
   */
  public async checkAgyUsage(nowMs = Date.now()): Promise<AgyUsageReport> {
    if (this.options.mode === "mock" && !this.options.cliRunner) {
      return {
        ok: true,
        remainingPercent: 100,
        lowQuotaWarning: null,
        quotas: [
          {
            modelGroup: "Gemini Models",
            windowLabel: "Five Hour Limit Remaining",
            remainingPercent: 100,
            resetAtUtc: null,
            resetAtBeijing: null,
            resetCountdown: null,
          },
        ],
        rawOutput: "mock usage: 100% remaining",
      };
    }
    if (!fs.existsSync(this.options.emptyCwd)) {
      fs.mkdirSync(this.options.emptyCwd, { recursive: true });
    }
    const res = await this.cliRunner(["usage"], this.options.emptyCwd);
    const raw = `${res.stdout}\n${res.stderr}`.trim();
    const quotas = parseAgyUsageQuotas(raw, nowMs);
    const geminiQuotas = quotas.filter((q) => /gemini/i.test(q.modelGroup));
    const minQuota =
      geminiQuotas.length > 0
        ? Math.min(...geminiQuotas.map((q) => q.remainingPercent))
        : quotas.length > 0
          ? Math.min(...quotas.map((q) => q.remainingPercent))
          : (() => {
              const m = raw.match(/(\d+(?:\.\d+)?)\s*%/);
              return m ? Number(m[1]) : null;
            })();

    const lowQuotaWarning =
      minQuota !== null && minQuota < this.lowQuotaAlertPercent
        ? `[系统预警] agy 剩余额度仅 ${minQuota}%（< ${this.lowQuotaAlertPercent}%），请注意配额。`
        : null;
    return {
      ok: res.exitCode === 0,
      remainingPercent: minQuota,
      lowQuotaWarning,
      quotas,
      rawOutput: raw,
    };
  }

  /**
   * 动态拉取主大脑可用模型清单（10 分钟内存缓存）：
   * - `agy_cli`：调用 `agy models`（20s 超时，失败优雅回退内置预设列表）；
   * - `openai_compat`：调用 `GET ${apiBaseUrl}/models`（10s 超时，失败优雅返回空列表并允许手动输入）。
   */
  public async listAvailableModels(
    forceRefresh = false,
    nowMs = Date.now(),
  ): Promise<{
    ok: true;
    provider: PrimaryLlmProvider;
    models: AgyModelItem[];
    cached: boolean;
    fallback: boolean;
    fetched_at: string;
  }> {
    if (
      !forceRefresh &&
      this.modelsCache &&
      this.modelsCache.provider === this.provider &&
      this.modelsCache.baseUrl === this.apiBaseUrl &&
      nowMs - this.modelsCache.fetchedAtMs < MODELS_CACHE_TTL_MS
    ) {
      return {
        ok: true,
        provider: this.provider,
        models: this.modelsCache.models,
        cached: true,
        fallback: this.modelsCache.fallback,
        fetched_at: new Date(this.modelsCache.fetchedAtMs).toISOString(),
      };
    }

    if (this.provider === "openai_compat") {
      const baseUrl = this.apiBaseUrl.trim().replace(/\/+$/, "");
      if (!baseUrl) {
        return {
          ok: true,
          provider: "openai_compat",
          models: [],
          cached: false,
          fallback: false,
          fetched_at: new Date(nowMs).toISOString(),
        };
      }
      const apiKey = this.apiKeyEnv ? (process.env[this.apiKeyEnv] ?? "").trim() : "";
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), MODELS_HTTP_TIMEOUT_MS);
      try {
        const headers: Record<string, string> = {};
        if (apiKey) headers.authorization = `Bearer ${apiKey}`;
        const res = await this.fetchImpl(`${baseUrl}/models`, {
          method: "GET",
          headers,
          signal: controller.signal,
        });
        if (res.ok) {
          const payload = (await res.json()) as {
            data?: Array<{ id?: string; name?: string }>;
          };
          const seen = new Set<string>();
          const models: AgyModelItem[] = [];
          for (const item of payload.data ?? []) {
            const id = typeof item?.id === "string" ? item.id.trim() : "";
            if (!id || !SAFE_AGY_MODEL_ID_RE.test(id) || seen.has(id)) continue;
            seen.add(id);
            const label =
              typeof item?.name === "string" && item.name.trim() ? item.name.trim() : id;
            models.push({ id, label });
          }
          models.sort((a, b) => a.id.localeCompare(b.id));
          this.modelsCache = {
            provider: "openai_compat",
            baseUrl: this.apiBaseUrl,
            models,
            fetchedAtMs: nowMs,
            fallback: false,
          };
          return {
            ok: true,
            provider: "openai_compat",
            models,
            cached: false,
            fallback: false,
            fetched_at: new Date(nowMs).toISOString(),
          };
        }
      } catch {
        // 服务商不支持 /models 或网络超时时优雅返回空列表
      } finally {
        clearTimeout(timer);
      }
      return {
        ok: true,
        provider: "openai_compat",
        models: [],
        cached: false,
        fallback: true,
        fetched_at: new Date(nowMs).toISOString(),
      };
    }

    if (this.options.mode === "mock" && !this.options.cliRunner) {
      this.modelsCache = {
        provider: "agy_cli",
        baseUrl: "",
        models: [...DEFAULT_AGY_MODELS],
        fetchedAtMs: nowMs,
        fallback: false,
      };
      return {
        ok: true,
        provider: "agy_cli",
        models: this.modelsCache.models,
        cached: false,
        fallback: false,
        fetched_at: new Date(nowMs).toISOString(),
      };
    }

    if (!fs.existsSync(this.options.emptyCwd)) {
      fs.mkdirSync(this.options.emptyCwd, { recursive: true });
    }

    try {
      const execRes = await new Promise<AgyCliExecResult>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`agy models timeout (${MODELS_CLI_TIMEOUT_MS}ms)`));
        }, MODELS_CLI_TIMEOUT_MS);
        this.cliRunner(["models"], this.options.emptyCwd).then(
          (val) => {
            clearTimeout(timer);
            resolve(val);
          },
          (err) => {
            clearTimeout(timer);
            reject(err);
          },
        );
      });

      const parsed = parseAgyModelsOutput(execRes.stdout);
      if (execRes.exitCode === 0 && parsed.length > 0) {
        this.modelsCache = {
          provider: "agy_cli",
          baseUrl: "",
          models: parsed,
          fetchedAtMs: nowMs,
          fallback: false,
        };
        return {
          ok: true,
          provider: "agy_cli",
          models: parsed,
          cached: false,
          fallback: false,
          fetched_at: new Date(nowMs).toISOString(),
        };
      }
    } catch {
      // 回退内置预设列表
    }

    const fallbackModels = [...DEFAULT_AGY_MODELS];
    this.modelsCache = {
      provider: "agy_cli",
      baseUrl: "",
      models: fallbackModels,
      fetchedAtMs: nowMs,
      fallback: true,
    };
    return {
      ok: true,
      provider: "agy_cli",
      models: fallbackModels,
      cached: false,
      fallback: true,
      fetched_at: new Date(nowMs).toISOString(),
    };
  }

  private parseAgyJsonOutput(stdout: string): {
    ok: boolean;
    text: string;
    sessionId?: string;
    error?: string;
  } {
    try {
      const obj = JSON.parse(stdout.trim()) as Record<string, unknown>;
      if (obj.status === "ERROR" || obj.error) {
        return {
          ok: false,
          text: "",
          error: String(obj.error ?? obj.message ?? "agy_status_error"),
        };
      }
      const text = String(obj.response ?? obj.text ?? obj.output ?? obj.result ?? "").trim();
      const sessionId =
        typeof obj.conversation_id === "string"
          ? obj.conversation_id
          : typeof obj.session_id === "string"
            ? obj.session_id
            : typeof obj.sessionId === "string"
              ? obj.sessionId
              : undefined;
      if (!text) {
        return { ok: false, text: "", error: "agy_empty_output" };
      }
      return { ok: true, text, sessionId };
    } catch (err) {
      return {
        ok: false,
        text: "",
        error: `agy_invalid_json: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  private buildRateLimitedAlert(reason: string, nowMs: number): string | undefined {
    const category = reason.split(":")[0].trim().slice(0, 40) || "agy_error";
    const key = `${KV_ALERT_PREFIX}${category}`;
    const lastMs = Number(this.options.stateDb.getKv(key) ?? "0");
    if (lastMs > 0 && nowMs - lastMs < ONE_HOUR_MS) {
      return undefined;
    }
    this.options.stateDb.setKv(key, String(nowMs));
    return `[系统告警] agy 调用异常（${category}），已自动切换 DeepSeek 顶替回复（同类报错 1 小时内仅告警一次）。`;
  }
}
