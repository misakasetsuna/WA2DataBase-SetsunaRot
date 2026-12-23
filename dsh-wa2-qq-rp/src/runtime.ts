import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseDocument } from "yaml";
import { loadPluginConfig } from "./config.js";
import { StateDb, type PromptTraceChannel, type PromptTraceInput } from "./db/stateDb.js";
import {
  DIARY_SETSUNA_NOTE_PROMPT_TEMPLATE,
  DIARY_V1_PROMPT_TEMPLATE,
  DiaryService,
  extractPureDiaryDraft,
} from "./diary/diaryService.js";
import { parseCommand } from "./gateway/commandParser.js";
import { MessageGateway } from "./gateway/gateway.js";
import {
  MediaProcessor,
  OpenAiCompatVisionClient,
  VISION_PROMPT,
  type VisionClient,
} from "./gateway/mediaProcessor.js";
import { KbReader } from "./kb/kbReader.js";
import {
  AgyClient,
  SAFE_AGY_MODEL_ID_RE,
  type AgyCliRunner,
  type AgyGenerateRequest,
  type FallbackLlmClient,
} from "./llm/agyClient.js";
import { GroupMemoryService } from "./memory/groupMemoryService.js";
import {
  COMPRESS_SYSTEM_PROMPT,
  CONSOLIDATE_SYSTEM_PROMPT,
  MemoryCompressor,
  OpenAiCompatMemoryLlmClient,
  type MemoryLlmClient,
} from "./memory/memoryCompressor.js";
import { planDeliveryBubbles } from "./output/deliveryPacer.js";
import { runPostCheck, type NameRewriteClient } from "./output/postCheck.js";
import { StickerEngine } from "./output/stickerEngine.js";
import { QA_PROMPT_TEMPLATE, QaHandler } from "./pipeline/qaHandler.js";
import {
  JointRouter,
  OpenAiCompatRouterClient,
  ROUTER_SYSTEM_PROMPT,
  type RouterLlmClient,
} from "./pipeline/router.js";
import { NightmareValve, StickySlotManager } from "./pipeline/stickyAndNightmare.js";
import {
  OpenAiCompatEvolutionLlmClient,
  PersonaEvolutionService,
  type PersonaEvolutionLlmClient,
} from "./memory/personaEvolutionService.js";
import {
  ANTI_TOOL_SHELL,
  STATIC_PERSONA_GROUP_RP,
  STATIC_PERSONA_OWNER_PRIVATE,
  buildDeltaPrompt,
  buildFullPrompt,
  formatEvolutionNotesBlock,
  type RecalledMemoryItem,
} from "./prompt/promptBuilder.js";
import { BangumiService } from "./tools/bangumiService.js";
import { ReminderService } from "./tools/reminderService.js";
import { URL_SUMMARY_PROMPT_TEMPLATE, UrlReader } from "./tools/urlReader.js";
import {
  ControlledWebSearch,
  DefaultMultiWebSearchClient,
  type WebSearchClient,
} from "./tools/webSearch.js";
import { LocalMockTransport } from "./transport/localMockTransport.js";
import { OneBotWsTransport } from "./transport/oneBotWsTransport.js";
import type { MergedTurnBatch, MessageTransport, PluginConfig } from "./types.js";
import { getLogicDate } from "./utils/time.js";
import { DiaryWebServer } from "./web/diaryServer.js";

const PLUGIN_ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const KV_LAST_USER_MSG_MS = "last_user_msg_ms";

export interface DirectOwnerChatInput {
  text?: string;
  imageBuffer?: Buffer;
  imageMime?: string;
  nowMs?: number;
}

export interface DirectOwnerChatResult {
  replies: string[];
  sticker: { filename: string; url: string } | null;
  user_turn_id: number;
  user_media_url: string | null;
  assistant_turn_ids: number[];
  created_at: string;
}

export interface CustomApiTestInput {
  target: "primary" | "router" | "vision";
  base_url?: string;
  model?: string;
  api_key?: string;
}

export interface CustomApiTestResult {
  ok: boolean;
  status?: number;
  latency_ms: number;
  model_used: string;
  reply_preview?: string;
  error?: string;
}

export function maskApiKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 6) return "***";
  if (trimmed.startsWith("sk-") && trimmed.length >= 9) {
    return `sk-***${trimmed.slice(-4)}`;
  }
  return `***${trimmed.slice(-4)}`;
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

export function upsertEnvFileKey(envFilePath: string, key: string, value: string): boolean {
  if (!envFilePath || !/^[A-Z0-9_]+$/i.test(key)) return false;
  if (!fs.existsSync(envFilePath)) return false;
  const cleanVal = value.replace(/[\r\n]/g, "").trim();
  const raw = fs.readFileSync(envFilePath, "utf8");
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  const keyRe = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=`);
  let replaced = false;
  const outLines = lines.map((line) => {
    if (keyRe.test(line)) {
      replaced = true;
      return `${key}=${cleanVal}`;
    }
    return line;
  });
  if (!replaced) {
    if (outLines.length > 0 && outLines[outLines.length - 1] === "") {
      outLines.splice(outLines.length - 1, 0, `${key}=${cleanVal}`);
    } else {
      outLines.push(`${key}=${cleanVal}`);
    }
  }
  const tmpPath = `${envFilePath}.tmp`;
  fs.writeFileSync(tmpPath, outLines.join(eol), { mode: 0o600 });
  fs.renameSync(tmpPath, envFilePath);
  try {
    fs.chmodSync(envFilePath, 0o600);
  } catch {
    // Windows 忽略 chmod
  }
  return true;
}

export interface RuntimeOverrides {
  baseDir?: string;
  transport?: MessageTransport;
  visionClient?: VisionClient;
  routerClient?: RouterLlmClient;
  fallbackClient?: FallbackLlmClient;
  rewriteClient?: NameRewriteClient;
  memoryLlmClient?: MemoryLlmClient;
  evolutionLlmClient?: PersonaEvolutionLlmClient;
  webSearchClient?: WebSearchClient;
  urlReader?: UrlReader;
  bangumiService?: BangumiService;
  customApiFetchImpl?: typeof fetch;
  envFilePath?: string;
  agyMockResponder?: (
    req: AgyGenerateRequest & { usedResume: boolean; sessionId: string | null },
  ) => Promise<{ ok: boolean; text?: string; sessionId?: string; error?: string }>;
  agyCliRunner?: AgyCliRunner;
  now?: () => number;
  nightmareRng?: () => number;
  pacerRng?: () => number;
  stickerRng?: () => number;
  deliveryDelayScale?: number; // 测试时可设为 0 跳过真实 sleep
  groupRpCooldownMs?: number;
  groupQaCooldownMs?: number;
}

export interface PromptTemplateItem {
  id: string;
  channel: PromptTraceChannel;
  title: string;
  description: string;
  content: string;
}

function createOpenAiCompatTextClient(
  config: PluginConfig,
  onPromptTrace?: (trace: PromptTraceInput) => void,
  fetchImpl?: typeof fetch,
): FallbackLlmClient {
  return {
    async completeText(
      prompt: string,
      meta?: { taskType?: string; scope?: string },
    ): Promise<string> {
      const t0 = performance.now();
      const taskType = meta?.taskType || "fallback";
      const scope = meta?.scope ?? "";
      const apiKey = process.env[config.router.api_key_env];
      if (!apiKey) {
        return "嗯……我在听呢，刚才稍微走了一下神，你继续说呀。";
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), config.router.timeout_ms);
      const activeFetch = fetchImpl ?? fetch;
      try {
        const url = `${config.router.base_url.replace(/\/+$/, "")}/chat/completions`;
        const res = await activeFetch(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: config.router.model,
            temperature: 0.6,
            messages: [{ role: "user", content: prompt }],
          }),
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`DeepSeek HTTP ${res.status}`);
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const out = data.choices?.[0]?.message?.content?.trim() ?? "";
        try {
          onPromptTrace?.({
            channel: "router",
            task_type: taskType,
            scope,
            model: config.router.model,
            system_prompt: "",
            user_prompt: prompt,
            response_text: out,
            duration_ms: Math.round(performance.now() - t0),
            ok: true,
          });
        } catch {
          // 静默忽略埋点异常
        }
        return out;
      } catch (err) {
        try {
          onPromptTrace?.({
            channel: "router",
            task_type: taskType,
            scope,
            model: config.router.model,
            system_prompt: "",
            user_prompt: prompt,
            duration_ms: Math.round(performance.now() - t0),
            ok: false,
            error_text: err instanceof Error ? err.message : String(err),
          });
        } catch {
          // 静默忽略埋点异常
        }
        throw err;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

function createDefaultRewriteClient(fallbackClient: FallbackLlmClient): NameRewriteClient {
  return {
    async rewriteWithoutHaruki(text: string): Promise<string> {
      const prompt =
        "请把下面这段雪菜的口语回复做极轻微的无痕改写，去掉所有“春希/春希君/春希くん/北原”称呼（改成“你”或自然省略），" +
        "保持原意与温柔语气不变，仅输出改写后的纯文本：\n" +
        text;
      return fallbackClient.completeText(prompt, {
        taskType: "name_rewrite",
        scope: "owner_private",
      });
    },
  };
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 纯 Node.js 核心引擎（零依赖 @deepseek-ai/cordis 与任何 DSH 内部 API）。
 * 可同时被极薄 DSH 插件壳（src/index.ts）或独立进程入口（src/standalone.ts）驱动。
 */
export class Wa2BotRuntime {
  public readonly config: PluginConfig;
  public readonly stateDb: StateDb;
  public readonly kbReader: KbReader;
  public readonly transport: MessageTransport;
  public readonly mediaProcessor: MediaProcessor;
  public readonly gateway: MessageGateway;
  public readonly router: JointRouter;
  public readonly stickyManager: StickySlotManager;
  public readonly nightmareValve: NightmareValve;
  public readonly agyClient: AgyClient;
  public readonly stickerEngine: StickerEngine;
  public readonly webSearch: ControlledWebSearch;
  public readonly urlReader: UrlReader;
  public readonly bangumiService: BangumiService;
  public readonly reminderService: ReminderService;
  public readonly memoryCompressor: MemoryCompressor;
  public readonly personaEvolutionService: PersonaEvolutionService;
  public readonly groupMemoryService: GroupMemoryService;
  public readonly diaryService: DiaryService;
  public readonly qaHandler: QaHandler;
  public readonly diaryWebServer: DiaryWebServer | null;

  private readonly now: () => number;
  private readonly pacerRng?: () => number;
  private readonly deliveryDelayScale: number;
  private readonly rewriteClient: NameRewriteClient;
  private readonly fallbackClient: FallbackLlmClient;
  private readonly configYamlPath: string;
  private readonly envFilePath?: string;
  private readonly customApiFetchImpl?: typeof fetch;
  private unsubscribeTransport: (() => void) | null = null;
  private qaPruneTimer: ReturnType<typeof setInterval> | null = null;
  private started = false;
  private stopped = false;

  constructor(
    rawConfig?: Record<string, unknown>,
    overrides: RuntimeOverrides = {},
  ) {
    const baseDir = overrides.baseDir ?? PLUGIN_ROOT_DIR;
    const explicitConfigPath =
      typeof rawConfig?.configPath === "string" && rawConfig.configPath.trim() !== ""
        ? rawConfig.configPath.trim()
        : undefined;
    this.configYamlPath = explicitConfigPath
      ? path.isAbsolute(explicitConfigPath)
        ? explicitConfigPath
        : path.resolve(baseDir, explicitConfigPath)
      : path.resolve(baseDir, "config.yaml");

    this.config = loadPluginConfig({
      baseDir,
      rawConfig,
    });
    this.now = overrides.now ?? (() => Date.now());
    this.pacerRng = overrides.pacerRng;
    this.deliveryDelayScale = overrides.deliveryDelayScale ?? 1;
    this.envFilePath = overrides.envFilePath;
    this.customApiFetchImpl = overrides.customApiFetchImpl;

    this.stateDb = new StateDb(this.config.state_db_path);
    this.kbReader = new KbReader(this.config.kb_sqlite_path);

    this.transport =
      overrides.transport ??
      (this.config.transport.mode === "onebot_ws"
        ? new OneBotWsTransport({
            host: this.config.transport.onebot_ws.host,
            port: this.config.transport.onebot_ws.port,
            path: this.config.transport.onebot_ws.path,
            bearerToken: this.config.transport.onebot_ws.bearer_token,
            tlsCertPath: this.config.transport.onebot_ws.tls_cert_path || undefined,
            tlsKeyPath: this.config.transport.onebot_ws.tls_key_path || undefined,
            heartbeatIntervalMs: this.config.transport.onebot_ws.heartbeat_interval_ms,
            offlineAlertMs: this.config.transport.onebot_ws.offline_alert_ms,
            now: this.now,
          })
        : new LocalMockTransport({
            httpEnabled: this.config.transport.local_mock.http_enabled,
            httpPort: this.config.transport.local_mock.http_port,
          }));

    const recordPromptTrace = (trace: PromptTraceInput) => {
      try {
        this.stateDb.insertPromptTrace(
          {
            ...trace,
            created_at: trace.created_at ?? new Date(this.now()).toISOString(),
          },
          150,
        );
      } catch {
        // 埋点写入异常静默吞掉，绝不影响正常聊天
      }
    };

    const resolvedVisionClient =
      overrides.visionClient ?? this.createDefaultVisionClient(recordPromptTrace);

    this.mediaProcessor = new MediaProcessor({
      stateDb: this.stateDb,
      visionClient: resolvedVisionClient,
      visionEnabled: this.config.vision.enabled,
      timeoutMs: this.config.vision.timeout_ms,
      fallbackCaption: this.config.vision.fallback_caption,
    });

    const routerClient: RouterLlmClient =
      overrides.routerClient ??
      new OpenAiCompatRouterClient({
        baseUrl: this.config.router.base_url,
        apiKeyEnv: this.config.router.api_key_env,
        model: this.config.router.model,
        timeoutMs: this.config.router.timeout_ms,
        fetchImpl: overrides.customApiFetchImpl,
        onPromptTrace: recordPromptTrace,
        getConfig: () => ({
          baseUrl: this.config.router.base_url,
          apiKeyEnv: this.config.router.api_key_env,
          model: this.config.router.model,
          timeoutMs: this.config.router.timeout_ms,
        }),
      });
    this.router = new JointRouter(routerClient);

    const fallbackClient =
      overrides.fallbackClient ??
      createOpenAiCompatTextClient(this.config, recordPromptTrace, overrides.customApiFetchImpl);
    this.fallbackClient = fallbackClient;
    this.rewriteClient =
      overrides.rewriteClient ?? createDefaultRewriteClient(fallbackClient);

    this.agyClient = new AgyClient({
      mode: this.config.agy.mode,
      provider: this.config.agy.provider,
      apiBaseUrl: this.config.agy.api_base_url,
      apiKeyEnv: this.config.agy.api_key_env,
      model: this.config.agy.model,
      emptyCwd: this.config.agy.empty_cwd,
      stateDb: this.stateDb,
      sessionReuseEnabled: this.config.agy.session_reuse_enabled,
      maxReuseGapMs: this.config.agy.max_reuse_gap_ms,
      maxReuseTurns: this.config.agy.max_reuse_turns,
      printTimeoutSec: this.config.agy.print_timeout_sec,
      lowQuotaAlertPercent: this.config.agy.low_quota_alert_percent,
      fallbackClient,
      mockResponder: overrides.agyMockResponder,
      cliRunner: overrides.agyCliRunner,
      fetchImpl: overrides.customApiFetchImpl,
      onPromptTrace: recordPromptTrace,
    });

    this.stickyManager = new StickySlotManager({
      stateDb: this.stateDb,
      defaultTurns: this.config.sticky.default_turns,
      maxScenes: this.config.sticky.max_scenes,
      maxLorebooks: this.config.sticky.max_lorebooks,
      now: () => new Date(this.now()),
    });

    this.nightmareValve = new NightmareValve({
      stateDb: this.stateDb,
      kbReader: this.kbReader,
      rng: overrides.nightmareRng,
      probRel0: this.config.nightmare.prob_rel0,
      probRel1: this.config.nightmare.prob_rel1,
      probRel2: this.config.nightmare.prob_rel2,
    });

    this.stickerEngine = new StickerEngine({
      stickersDir: this.config.stickers.dir,
      enabled: this.config.stickers.enabled,
      triggerProb: this.config.stickers.trigger_prob,
      rng: overrides.stickerRng,
    });

    this.webSearch = new ControlledWebSearch(
      overrides.webSearchClient ?? new DefaultMultiWebSearchClient(),
      900,
      (ev) => {
        recordPromptTrace({
          channel: "router",
          task_type: "web_search",
          scope: "owner_private",
          model: "multi-web-search",
          user_prompt: `query=${ev.query} (hits=${ev.hitCount})`,
          response_text: ev.reference ?? "",
          duration_ms: ev.durationMs,
          ok: ev.ok,
          error_text: ev.error,
        });
      },
    );
    this.urlReader = overrides.urlReader ?? new UrlReader({ llmClient: fallbackClient });
    this.bangumiService =
      overrides.bangumiService ??
      new BangumiService({
        stateDb: this.stateDb,
        accessToken: this.config.bangumi.access_token,
        accessTokenEnv: this.config.bangumi.access_token_env,
        baseUrl: this.config.bangumi.base_url,
        timeoutMs: this.config.bangumi.timeout_ms,
        now: this.now,
      });

    this.reminderService = new ReminderService({
      stateDb: this.stateDb,
      ownerQq: this.config.owner_qq,
      transport: this.transport,
      agyClient: this.agyClient,
      rewriteClient: this.rewriteClient,
      pollIntervalMs: this.config.reminders.poll_interval_ms,
      now: this.now,
    });

    const defaultMemoryLlmClient: MemoryLlmClient =
      overrides.memoryLlmClient ??
      new OpenAiCompatMemoryLlmClient({
        baseUrl: this.config.router.base_url,
        apiKeyEnv: this.config.router.api_key_env,
        model: this.config.router.model,
        timeoutMs: this.config.router.timeout_ms,
        fetchImpl: overrides.customApiFetchImpl,
        onPromptTrace: recordPromptTrace,
        getConfig: () => ({
          baseUrl: this.config.router.base_url,
          apiKeyEnv: this.config.router.api_key_env,
          model: this.config.router.model,
          timeoutMs: this.config.router.timeout_ms,
        }),
      });

    this.memoryCompressor = new MemoryCompressor({
      stateDb: this.stateDb,
      llmClient: defaultMemoryLlmClient,
      windowTurns: this.config.memory.window_turns,
      compressThresholdTurns: this.config.memory.compress_threshold_turns,
    });

    const defaultEvolutionLlmClient: PersonaEvolutionLlmClient =
      overrides.evolutionLlmClient ??
      new OpenAiCompatEvolutionLlmClient({
        baseUrl: this.config.router.base_url,
        apiKeyEnv: this.config.router.api_key_env,
        model: this.config.router.model,
        timeoutMs: 15_000,
        onPromptTrace: recordPromptTrace,
      });

    this.personaEvolutionService = new PersonaEvolutionService({
      stateDb: this.stateDb,
      llmClient: defaultEvolutionLlmClient,
      enabled: this.config.persona.evolution_enabled,
      mode: this.config.persona.evolution_mode,
      now: this.now,
    });

    this.groupMemoryService = new GroupMemoryService({
      stateDb: this.stateDb,
      llmClient: fallbackClient,
    });

    this.diaryService = new DiaryService({
      stateDb: this.stateDb,
      agyClient: this.agyClient,
      diaryDir: this.config.diary.dir,
      diaryModel: this.config.agy.diary_model,
      autoGoodnightEnabled: this.config.diary.auto_goodnight_enabled,
      fallbackHourCst: this.config.diary.fallback_hour_cst,
      minTurns: this.config.diary.min_turns,
      appendMinTurns: this.config.diary.append_min_turns,
      includeSetsunaNote: this.config.diary.include_setsuna_note,
      rewriteClient: this.rewriteClient,
      onDiaryCompleted: async () => {
        await this.compactAndResetAgySession("owner_private");
        void this.personaEvolutionService.evolveIfNeeded(this.now()).catch(() => {});
      },
      now: this.now,
    });

    this.qaHandler = new QaHandler({
      kbReader: this.kbReader,
      stateDb: this.stateDb,
      deepseekClient: fallbackClient,
      agyClient: this.agyClient,
    });

    this.diaryWebServer = this.config.web.enabled
      ? new DiaryWebServer({
          host: this.config.web.host,
          port: this.config.web.port,
          tlsCertPath: this.config.web.tls_cert_path || undefined,
          tlsKeyPath: this.config.web.tls_key_path || undefined,
          authToken: this.config.web.auth_token,
          loginPassword: this.config.web.login_password,
          backupLatestPath: this.config.web.backup_latest_path,
          maxFailedAttempts: this.config.web.max_failed_attempts,
          lockoutMs: this.config.web.lockout_ms,
          stateDb: this.stateDb,
          transport: this.transport,
          agyClient: this.agyClient,
          stickyManager: this.stickyManager,
          stickerEngine: this.stickerEngine,
          stickersDir: this.config.stickers.dir,
          reminderService: this.reminderService,
          diaryService: this.diaryService,
          diaryDir: this.config.diary.dir,
          personaEvolutionService: this.personaEvolutionService,
          bangumiService: this.bangumiService,
          syncRelayDir:
            this.config.state_db_path === ":memory:"
              ? undefined
              : path.join(path.dirname(this.config.state_db_path), "sync_relay"),
          chatMediaDir:
            this.config.state_db_path === ":memory:"
              ? undefined
              : path.join(path.dirname(this.config.state_db_path), "chat_media"),
          bgmCoverCacheDir:
            this.config.state_db_path === ":memory:"
              ? undefined
              : path.join(path.dirname(this.config.state_db_path), "bgm_cover_cache"),
          handleDirectOwnerChat: (input) => this.handleDirectOwnerChat(input),
          testCustomApi: (input) => this.testCustomOpenAiApi(input),
          getPromptTemplates: () => this.getPromptTemplates(),
          getSafeSettings: () => this.getSafeSettings(),
          updateSafeSettings: (patch) => this.updateSafeSettings(patch),
          getGroupDailyAgyUsage: () => {
            const logicDate = getLogicDate(this.now());
            const used = Number(this.stateDb.getKv(`group_agy_used:${logicDate}`) ?? "0");
            return { used, limit: this.config.group_daily_agy_limit, logicDate };
          },
          compactAndResetSession: () => this.compactAndResetAgySession("owner_private"),
          now: this.now,
        })
      : null;

    this.gateway = new MessageGateway({
      config: this.config,
      stateDb: this.stateDb,
      mediaProcessor: this.mediaProcessor,
      groupRpCooldownMs: overrides.groupRpCooldownMs,
      groupQaCooldownMs: overrides.groupQaCooldownMs,
      now: this.now,
      handlers: {
        onRpBatch: (batch) => this.processRpBatch(batch),
        onCommand: (event) => this.handleCommand(event),
        onQaMessage: async (event) => {
          const qaRes = await this.qaHandler.answer({
            sessionKey: event.sessionKey,
            query: event.message.text,
            useAgy: false,
            recordQaTurn: true,
            nowMs: this.now(),
          });
          const sentId = await this.transport.sendMessage({
            chatType: event.message.original.chatType,
            userId: event.message.original.userId,
            groupId: event.message.original.groupId,
            replyToMessageId:
              event.message.original.chatType === "group"
                ? event.message.original.messageId
                : undefined,
            text: qaRes.replyText,
            isRp: false,
          });
          this.gateway.recordSentMessage(sentId, "qa");
        },
      },
    });
  }

  private resolveVisionBaseUrl(): string {
    return (
      this.config.vision.base_url.trim() ||
      this.config.embedding.base_url.trim() ||
      process.env.EMBED_BASE_URL?.trim() ||
      "https://api.siliconflow.cn/v1"
    );
  }

  private resolveVisionApiKey(): string {
    return (
      (this.config.vision.api_key_env
        ? (process.env[this.config.vision.api_key_env] ?? "").trim()
        : "") ||
      this.config.vision.api_key.trim() ||
      this.config.embedding.api_key.trim() ||
      (this.config.embedding.api_key_env
        ? (process.env[this.config.embedding.api_key_env] ?? "").trim()
        : "") ||
      process.env.EMBED_API_KEY?.trim() ||
      ""
    );
  }

  private resolveRouterApiKey(): string {
    return (this.config.router.api_key_env ? (process.env[this.config.router.api_key_env] ?? "").trim() : "");
  }

  private resolvePrimaryApiKey(): string {
    const envName = this.config.agy.api_key_env || "PRIMARY_LLM_API_KEY";
    return (process.env[envName] ?? "").trim();
  }

  private resolveEnvFilePath(): string {
    return (
      this.envFilePath?.trim() ||
      process.env.WA2_ENV_FILE?.trim() ||
      "/opt/wa2-bot/env/wa2-bot.env"
    );
  }

  private createDefaultVisionClient(onPromptTrace?: (trace: PromptTraceInput) => void): VisionClient {
    return new OpenAiCompatVisionClient({
      baseUrl: this.resolveVisionBaseUrl(),
      apiKey: this.resolveVisionApiKey(),
      model: this.config.vision.model || "Qwen/Qwen3-VL-8B-Instruct",
      downloadTimeoutMs: 8_000,
      apiTimeoutMs: this.config.vision.timeout_ms,
      fetchImpl: this.customApiFetchImpl,
      onPromptTrace,
      getConfig: () => ({
        baseUrl: this.resolveVisionBaseUrl(),
        apiKey: this.resolveVisionApiKey(),
        model: this.config.vision.model || "Qwen/Qwen3-VL-8B-Instruct",
        apiTimeoutMs: this.config.vision.timeout_ms,
      }),
    });
  }

  /**
   * 导出后端真实生效的 8 组静态提示词模板总览（供「提示词透视」只读查看，绝不包含任何密钥）。
   */
  public getPromptTemplates(): PromptTemplateItem[] {
    const privatePersonaParts: string[] = [STATIC_PERSONA_OWNER_PRIVATE];
    if (this.config.persona.custom_nickname.trim()) {
      privatePersonaParts.push(
        `- 专属称呼偏好（当前生效）：私聊时可以自然地称呼对方为「${this.config.persona.custom_nickname.trim()}」。`,
      );
    }
    if (this.config.persona.private_extra_prompt.trim()) {
      privatePersonaParts.push(
        `- 私聊补充设定（当前生效）：${this.config.persona.private_extra_prompt.trim()}`,
      );
    }
    if (this.config.persona.evolution_enabled) {
      const activeEvo = this.stateDb.listEvolutionNotes("active").slice(0, 15);
      const evoBlock = formatEvolutionNotesBlock(activeEvo, 15, 650);
      if (evoBlock) {
        privatePersonaParts.push(`【长期相处默契（当前生效）】\n${evoBlock}`);
      }
    }

    const groupPersonaParts: string[] = [STATIC_PERSONA_GROUP_RP];
    if (this.config.persona.group_extra_prompt.trim()) {
      groupPersonaParts.push(
        `- 群聊补充设定（当前生效）：${this.config.persona.group_extra_prompt.trim()}`,
      );
    }

    return [
      {
        id: "owner_private_persona",
        channel: "primary",
        title: "Owner 私聊人设底座",
        description: "一对一私聊时的核心雪菜人格设定（含当前生效的专属称呼与私聊微调指令）",
        content: privatePersonaParts.join("\n"),
      },
      {
        id: "group_rp_persona",
        channel: "primary",
        title: "白名单群聊人设底座",
        description: "公共群聊唤醒时的邻家女孩雪菜人设（含当前生效的群聊微调指令，与私聊物理隔离）",
        content: groupPersonaParts.join("\n"),
      },
      {
        id: "anti_tool_shell",
        channel: "primary",
        title: "防工具纯文本输出铁律（ANTI_TOOL_SHELL）",
        description: "每轮主大脑对话置顶的纯文本输出与防舞台剧/防 Markdown 铁律",
        content: ANTI_TOOL_SHELL,
      },
      {
        id: "router_system_prompt",
        channel: "router",
        title: "副手联合路由器系统提示词（ROUTER_SYSTEM_PROMPT）",
        description: "每轮对话前置调用，负责检索关键词、情绪、晚安意图、噩梦相关度、提醒与 Bangumi 意图判断",
        content: ROUTER_SYSTEM_PROMPT,
      },
      {
        id: "memory_and_profile_prompts",
        channel: "router",
        title: "记忆压卡 & 每周画像整理系统提示词",
        description: "滑出窗口对话浓缩为结构化事件卡，以及每周去重整理用户长期画像的副手系统提示词",
        content: `【一、长时记忆压卡（memory_compress）】\n${COMPRESS_SYSTEM_PROMPT}\n\n【二、每周长期画像整理（profile_consolidate）】\n${CONSOLIDATE_SYSTEM_PROMPT}`,
      },
      {
        id: "diary_two_stage_prompts",
        channel: "primary",
        title: "每日日记初稿 V1 & 两阶段雪菜小记 V2 提示词",
        description: "两阶段日记工作流：先生成第一人称纯正文初稿 V1，再对照 V1/V2 生成 120–260 字雪菜小记",
        content: `【阶段一 · 用户第一人称日记初稿 V1（diary_v1）】\n${DIARY_V1_PROMPT_TEMPLATE}\n\n【阶段二 · 对照 V1/V2 生成雪菜小记（diary_setsuna_note）】\n${DIARY_SETSUNA_NOTE_PROMPT_TEMPLATE}`,
      },
      {
        id: "vision_caption_prompt",
        channel: "vision",
        title: "图片 / 表情包识图提示词（VISION_PROMPT）",
        description: "收到图片或表情包时发给多模态视觉模型的客观描述提示词（不记录原始图片 Base64）",
        content: VISION_PROMPT,
      },
      {
        id: "qa_and_url_summary_prompts",
        channel: "router",
        title: "/wa2 考据问答 & 网页 URL 摘要提示词",
        description: "上帝视角原作考据问答与私聊自动读网页浓缩摘要使用的副手提示词",
        content: `【一、/wa2 全量原作考据问答（qa）】\n${QA_PROMPT_TEMPLATE}\n\n【二、私聊网页正文浓缩摘要（url_summary）】\n${URL_SUMMARY_PROMPT_TEMPLATE}`,
      },
    ];
  }

  public async testCustomOpenAiApi(input: CustomApiTestInput): Promise<CustomApiTestResult> {
    const t0 = performance.now();
    const isPrimary = input.target === "primary";
    const isVision = input.target === "vision";
    const baseUrl = (
      input.base_url?.trim() ||
      (isPrimary
        ? this.config.agy.api_base_url.trim()
        : isVision
          ? this.resolveVisionBaseUrl()
          : this.config.router.base_url.trim())
    ).replace(/\/+$/, "");
    const model =
      input.model?.trim() ||
      (isPrimary
        ? this.config.agy.model
        : isVision
          ? this.config.vision.model || "Qwen/Qwen3-VL-8B-Instruct"
          : this.config.router.model);
    const apiKey =
      input.api_key?.trim() ||
      (isPrimary
        ? this.resolvePrimaryApiKey()
        : isVision
          ? this.resolveVisionApiKey()
          : this.resolveRouterApiKey());

    if (!baseUrl || !isValidHttpUrl(baseUrl)) {
      return {
        ok: false,
        latency_ms: Math.round(performance.now() - t0),
        model_used: model,
        error: "Base URL 格式无效（须以 http:// 或 https:// 开头）",
      };
    }
    if (!model) {
      return {
        ok: false,
        latency_ms: Math.round(performance.now() - t0),
        model_used: "",
        error: "Model 名称不能为空",
      };
    }
    if (!apiKey) {
      return {
        ok: false,
        latency_ms: Math.round(performance.now() - t0),
        model_used: model,
        error: "尚未配置对应的 API Key",
      };
    }

    const fetchImpl = this.customApiFetchImpl ?? fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          max_tokens: 8,
          temperature: 0,
          messages: [{ role: "user", content: "hi" }],
        }),
        signal: controller.signal,
      });
      const latency = Math.round(performance.now() - t0);
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        return {
          ok: false,
          status: res.status,
          latency_ms: latency,
          model_used: model,
          error: `HTTP ${res.status}${errText ? `: ${errText.slice(0, 120)}` : ""}`,
        };
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const preview = (data.choices?.[0]?.message?.content ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
      return {
        ok: true,
        status: res.status,
        latency_ms: latency,
        model_used: model,
        reply_preview: preview || "OK",
      };
    } catch (err) {
      return {
        ok: false,
        latency_ms: Math.round(performance.now() - t0),
        model_used: model,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  public async start(): Promise<void> {
    if (this.started || this.stopped) return;
    this.started = true;

    this.unsubscribeTransport = this.transport.onMessage(async (msg) => {
      await this.gateway.handleIncoming(msg);
    });
    await this.transport.start();
    if (this.diaryWebServer) {
      await this.diaryWebServer.start();
    }

    this.reminderService.startPolling();
    this.diaryService.startScheduler();

    this.qaPruneTimer = setInterval(() => {
      const ms = this.now();
      this.stateDb.pruneExpiredQaTurns(ms, this.config.gateway.qa_ttl_ms);
      this.stateDb.pruneOldAuditLogs(ms, this.config.audit.retention_days);
    }, 5 * 60 * 1000);
    this.qaPruneTimer.unref?.();
  }

  public async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;

    if (this.qaPruneTimer) {
      clearInterval(this.qaPruneTimer);
      this.qaPruneTimer = null;
    }
    this.reminderService.stopPolling();
    this.diaryService.stopScheduler();
    this.unsubscribeTransport?.();
    this.unsubscribeTransport = null;
    this.gateway.dispose();
    if (this.diaryWebServer) {
      await this.diaryWebServer.stop();
    }
    await this.transport.stop();
    this.kbReader.close();
    this.stateDb.close();
  }

  /**
   * 压缩并刷新 Owner 私聊 agy 会话（供满轮自动换档、日记后换档与控制台手动按钮复用）。
   */
  public async compactAndResetAgySession(
    scope = "owner_private",
  ): Promise<{ compressed: boolean; archivedCount: number; cardId?: number; sessionReset: true }> {
    const nowMs = this.now();
    const comp = await this.memoryCompressor.compressIfNeeded(scope, nowMs, { force: true });
    if (scope === "owner_private") {
      void this.memoryCompressor.consolidateProfileFactsIfNeeded(nowMs).catch(() => {});
    }
    this.agyClient.resetSession();
    return { ...comp, sessionReset: true };
  }

  /**
   * 仅返回 6 大分组白名单纯功能设置（绝对不含任何 API Key / Token / Password / 端口 / 路径）。
   */
  public buildOwnerCapabilitiesLine(): string {
    const items: string[] = [];
    if (this.config.vision.enabled) items.push("识图");
    if (this.config.owner_tools.web_search_enabled) items.push("联网查询");
    if (this.config.owner_tools.url_reader_enabled) items.push("读网页");
    if (this.config.owner_tools.reminders_enabled) items.push("定时提醒");
    if (this.config.owner_tools.bangumi_enabled) {
      items.push(
        this.bangumiService.isTokenConfigured()
          ? "Bangumi 追番管理（已绑定账号）"
          : "Bangumi 追番管理（未绑定令牌）",
      );
    }
    return `当前可用私聊能力：${items.length > 0 ? items.join("、") : "基础对话"}`;
  }

  public getSafeSettings(): Record<string, unknown> {
    const primaryKey = this.resolvePrimaryApiKey();
    const routerKey = this.resolveRouterApiKey();
    const visionKey = this.resolveVisionApiKey();
    return {
      agy: {
        provider: this.config.agy.provider,
        api_base_url: this.config.agy.api_base_url,
        api_key_env: this.config.agy.api_key_env,
        api_key_configured: primaryKey.length > 0,
        api_key_masked: maskApiKey(primaryKey),
        model: this.config.agy.model,
        diary_model: this.config.agy.diary_model,
        group_model: this.config.agy.group_model,
        print_timeout_sec: this.config.agy.print_timeout_sec,
        low_quota_alert_percent: this.config.agy.low_quota_alert_percent,
        session_reuse_enabled: this.config.agy.session_reuse_enabled,
        max_reuse_gap_minutes: this.config.agy.max_reuse_gap_minutes,
        max_reuse_turns: this.config.agy.max_reuse_turns,
      },
      router: {
        base_url: this.config.router.base_url,
        model: this.config.router.model,
        timeout_ms: this.config.router.timeout_ms,
        api_key_env: this.config.router.api_key_env,
        api_key_configured: routerKey.length > 0,
        api_key_masked: maskApiKey(routerKey),
      },
      vision: {
        enabled: this.config.vision.enabled,
        base_url: this.resolveVisionBaseUrl(),
        model: this.config.vision.model,
        timeout_ms: this.config.vision.timeout_ms,
        api_key_env: this.config.vision.api_key_env,
        api_key_configured: visionKey.length > 0,
        api_key_masked: maskApiKey(visionKey),
      },
      alerts: {
        edge_offline_minutes: this.config.alerts.edge_offline_minutes,
      },
      postcheck: {
        forbid_haruki_in_private: this.config.postcheck.forbid_haruki_in_private,
      },
      persona: {
        custom_nickname: this.config.persona.custom_nickname,
        private_extra_prompt: this.config.persona.private_extra_prompt,
        group_extra_prompt: this.config.persona.group_extra_prompt,
        evolution_enabled: this.config.persona.evolution_enabled,
        evolution_mode: this.config.persona.evolution_mode,
      },
      owner_tools: {
        web_search_enabled: this.config.owner_tools.web_search_enabled,
        reminders_enabled: this.config.owner_tools.reminders_enabled,
        url_reader_enabled: this.config.owner_tools.url_reader_enabled,
        bangumi_enabled: this.config.owner_tools.bangumi_enabled,
      },
      debounce: {
        window_ms: this.config.gateway.debounce_ms,
        max_wait_ms: this.config.gateway.max_window_ms,
      },
      delivery: {
        split_enabled: this.config.delivery.split_enabled,
        delay_scale: this.config.delivery.delay_scale,
        qq_face_enabled: this.config.delivery.qq_face_enabled,
      },
      stickers: {
        enabled: this.config.stickers.enabled,
        probability: this.config.stickers.trigger_prob,
      },
      nightmare: {
        prob_rel0: this.config.nightmare.prob_rel0,
        prob_rel1: this.config.nightmare.prob_rel1,
        prob_rel2: this.config.nightmare.prob_rel2,
      },
      prompt: {
        max_tokens: this.config.prompt.max_tokens,
        recent_window_turns: this.config.prompt.recent_window_turns,
      },
      sticky: {
        default_turns: this.config.sticky.default_turns,
      },
      retrieval: {
        lorebook_budget_tokens: this.config.retrieval.lorebook_budget_tokens,
        scene_top_k: this.config.retrieval.scene_top_k,
        vector_enabled: this.config.retrieval.vector_enabled,
      },
      diary: {
        auto_goodnight_enabled: this.config.diary.auto_goodnight_enabled,
        fallback_hour_cst: this.config.diary.fallback_hour_cst,
        min_turns_to_write: this.config.diary.min_turns,
        min_turns_to_append: this.config.diary.append_min_turns,
        include_setsuna_note: this.config.diary.include_setsuna_note,
      },
      phase4: {
        enabled: this.config.phase4_enabled,
        whitelist_groups: [...this.config.allowed_groups],
        group_daily_agy_limit: this.config.group_daily_agy_limit,
        wake_prefixes: [...this.config.phase4.wake_prefixes],
        group_qa_enabled: this.config.phase4.group_qa_enabled,
        group_stickers_enabled: this.config.phase4.group_stickers_enabled,
        group_nightmare_enabled: this.config.phase4.group_nightmare_enabled,
        group_rp_cooldown_sec: this.config.phase4.group_rp_cooldown_sec,
        group_qa_cooldown_sec: this.config.phase4.group_qa_cooldown_sec,
        group_context_messages: this.config.phase4.group_context_messages,
      },
    };
  }

  /**
   * 严格白名单热更新 6 大分组纯功能设置，并无损原子写回 config.yaml（保持 0600，原样保留全部密钥/Token/TLS）。
   */
  public updateSafeSettings(patch: Record<string, unknown>): {
    settings: Record<string, unknown>;
    ignoredKeys: string[];
  } {
    const allowedTop = new Set([
      "agy",
      "router",
      "vision",
      "alerts",
      "postcheck",
      "persona",
      "owner_tools",
      "debounce",
      "delivery",
      "stickers",
      "nightmare",
      "prompt",
      "sticky",
      "retrieval",
      "diary",
      "phase4",
    ]);
    const ignoredKeys: string[] = [];
    for (const k of Object.keys(patch)) {
      if (!allowedTop.has(k)) ignoredKeys.push(k);
    }

    const isObj = (v: unknown): v is Record<string, unknown> =>
      typeof v === "object" && v !== null && !Array.isArray(v);
    const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
    const checkNested = (parent: string, obj: Record<string, unknown>, allowed: Set<string>) => {
      for (const k of Object.keys(obj)) {
        if (!allowed.has(k)) ignoredKeys.push(`${parent}.${k}`);
      }
    };

    if (isObj(patch.agy)) {
      const a = patch.agy;
      checkNested(
        "agy",
        a,
        new Set([
          "provider",
          "api_base_url",
          "api_key",
          "model",
          "diary_model",
          "group_model",
          "print_timeout_sec",
          "low_quota_alert_percent",
          "session_reuse_enabled",
          "max_reuse_gap_minutes",
          "max_reuse_turns",
        ]),
      );
      if (a.provider === "agy_cli" || a.provider === "openai_compat") {
        this.config.agy.provider = a.provider;
      }
      if (typeof a.api_base_url === "string") {
        const trimmedUrl = a.api_base_url.trim();
        if (trimmedUrl === "" || isValidHttpUrl(trimmedUrl)) {
          this.config.agy.api_base_url = trimmedUrl.replace(/\/+$/, "");
        }
      }
      if (typeof a.api_key === "string" && a.api_key.trim()) {
        const cleanKey = a.api_key.trim();
        const envName = this.config.agy.api_key_env || "PRIMARY_LLM_API_KEY";
        process.env[envName] = cleanKey;
        upsertEnvFileKey(this.resolveEnvFilePath(), envName, cleanKey);
      }
      if (typeof a.model === "string" && SAFE_AGY_MODEL_ID_RE.test(a.model.trim())) {
        this.config.agy.model = a.model.trim();
      }
      if (typeof a.diary_model === "string" && SAFE_AGY_MODEL_ID_RE.test(a.diary_model.trim())) {
        this.config.agy.diary_model = a.diary_model.trim();
        this.diaryService.setDiaryModel(this.config.agy.diary_model);
      }
      if (typeof a.group_model === "string" && SAFE_AGY_MODEL_ID_RE.test(a.group_model.trim())) {
        this.config.agy.group_model = a.group_model.trim();
      }
      if (typeof a.print_timeout_sec === "number" && Number.isFinite(a.print_timeout_sec)) {
        this.config.agy.print_timeout_sec = clamp(Math.round(a.print_timeout_sec), 30, 120);
      }
      if (typeof a.low_quota_alert_percent === "number" && Number.isFinite(a.low_quota_alert_percent)) {
        this.config.agy.low_quota_alert_percent = clamp(Math.round(a.low_quota_alert_percent), 1, 50);
      }
      if (typeof a.session_reuse_enabled === "boolean") {
        this.config.agy.session_reuse_enabled = a.session_reuse_enabled;
      }
      if (typeof a.max_reuse_gap_minutes === "number" && Number.isFinite(a.max_reuse_gap_minutes)) {
        this.config.agy.max_reuse_gap_minutes = clamp(Math.round(a.max_reuse_gap_minutes), 10, 10080);
        this.config.agy.max_reuse_gap_ms = this.config.agy.max_reuse_gap_minutes * 60 * 1000;
      }
      if (typeof a.max_reuse_turns === "number" && Number.isFinite(a.max_reuse_turns)) {
        this.config.agy.max_reuse_turns = clamp(Math.round(a.max_reuse_turns), 5, 200);
      }
      this.agyClient.updateReuseConfig({
        provider: this.config.agy.provider,
        apiBaseUrl: this.config.agy.api_base_url,
        apiKeyEnv: this.config.agy.api_key_env,
        model: this.config.agy.model,
        sessionReuseEnabled: this.config.agy.session_reuse_enabled,
        maxReuseGapMs: this.config.agy.max_reuse_gap_ms,
        maxReuseTurns: this.config.agy.max_reuse_turns,
        printTimeoutSec: this.config.agy.print_timeout_sec,
        lowQuotaAlertPercent: this.config.agy.low_quota_alert_percent,
      });
    }

    if (isObj(patch.router)) {
      const r = patch.router;
      checkNested("router", r, new Set(["base_url", "model", "timeout_ms", "api_key"]));
      if (typeof r.base_url === "string" && r.base_url.trim() && isValidHttpUrl(r.base_url)) {
        this.config.router.base_url = r.base_url.trim().replace(/\/+$/, "");
      }
      if (typeof r.model === "string" && r.model.trim()) {
        this.config.router.model = r.model.trim().slice(0, 120);
      }
      if (typeof r.timeout_ms === "number" && Number.isFinite(r.timeout_ms)) {
        this.config.router.timeout_ms = clamp(Math.round(r.timeout_ms), 5000, 60_000);
      }
      if (typeof r.api_key === "string" && r.api_key.trim()) {
        const cleanKey = r.api_key.trim();
        const envName = this.config.router.api_key_env || "DEEPSEEK_API_KEY";
        process.env[envName] = cleanKey;
        upsertEnvFileKey(this.resolveEnvFilePath(), envName, cleanKey);
      }
    }

    if (isObj(patch.vision)) {
      const v = patch.vision;
      checkNested("vision", v, new Set(["enabled", "base_url", "model", "timeout_ms", "api_key"]));
      if (typeof v.enabled === "boolean") {
        this.config.vision.enabled = v.enabled;
        this.mediaProcessor.setVisionEnabled(v.enabled);
      }
      if (typeof v.base_url === "string") {
        const trimmedUrl = v.base_url.trim();
        if (trimmedUrl === "" || isValidHttpUrl(trimmedUrl)) {
          this.config.vision.base_url = trimmedUrl.replace(/\/+$/, "");
        }
      }
      if (typeof v.model === "string" && v.model.trim()) {
        this.config.vision.model = v.model.trim().slice(0, 120);
      }
      if (typeof v.timeout_ms === "number" && Number.isFinite(v.timeout_ms)) {
        this.config.vision.timeout_ms = clamp(Math.round(v.timeout_ms), 5000, 60_000);
        this.mediaProcessor.setTimeoutMs(this.config.vision.timeout_ms);
      }
      if (typeof v.api_key === "string" && v.api_key.trim()) {
        const cleanKey = v.api_key.trim();
        const envName = this.config.vision.api_key_env || "VISION_API_KEY";
        process.env[envName] = cleanKey;
        // 严禁把明文 api_key 写入 config.yaml，仅持久化至 0600 的 .env 文件
        this.config.vision.api_key = "";
        upsertEnvFileKey(this.resolveEnvFilePath(), envName, cleanKey);
      }
    }

    if (isObj(patch.alerts)) {
      const al = patch.alerts;
      checkNested("alerts", al, new Set(["edge_offline_minutes"]));
      if (typeof al.edge_offline_minutes === "number" && Number.isFinite(al.edge_offline_minutes)) {
        this.config.alerts.edge_offline_minutes = clamp(Math.round(al.edge_offline_minutes), 1, 60);
        this.config.transport.onebot_ws.offline_alert_ms =
          this.config.alerts.edge_offline_minutes * 60 * 1000;
        if (this.transport instanceof OneBotWsTransport) {
          this.transport.setOfflineAlertMs(this.config.transport.onebot_ws.offline_alert_ms);
        }
      }
    }

    if (isObj(patch.postcheck)) {
      const pc = patch.postcheck;
      checkNested("postcheck", pc, new Set(["forbid_haruki_in_private"]));
      if (typeof pc.forbid_haruki_in_private === "boolean") {
        this.config.postcheck.forbid_haruki_in_private = pc.forbid_haruki_in_private;
      }
    }

    if (isObj(patch.persona)) {
      const pe = patch.persona;
      checkNested(
        "persona",
        pe,
        new Set([
          "custom_nickname",
          "private_extra_prompt",
          "group_extra_prompt",
          "evolution_enabled",
          "evolution_mode",
        ]),
      );
      if (typeof pe.custom_nickname === "string") {
        this.config.persona.custom_nickname = pe.custom_nickname.trim().slice(0, 20);
      }
      if (typeof pe.private_extra_prompt === "string") {
        this.config.persona.private_extra_prompt = pe.private_extra_prompt.trim().slice(0, 300);
      }
      if (typeof pe.group_extra_prompt === "string") {
        this.config.persona.group_extra_prompt = pe.group_extra_prompt.trim().slice(0, 300);
      }
      if (typeof pe.evolution_enabled === "boolean") {
        this.config.persona.evolution_enabled = pe.evolution_enabled;
      }
      if (pe.evolution_mode === "auto" || pe.evolution_mode === "review") {
        this.config.persona.evolution_mode = pe.evolution_mode;
      }
      this.personaEvolutionService.updateSettings({
        enabled: this.config.persona.evolution_enabled,
        mode: this.config.persona.evolution_mode,
      });
    }

    if (isObj(patch.owner_tools)) {
      const ot = patch.owner_tools;
      checkNested(
        "owner_tools",
        ot,
        new Set(["web_search_enabled", "reminders_enabled", "url_reader_enabled", "bangumi_enabled"]),
      );
      if (typeof ot.web_search_enabled === "boolean") {
        this.config.owner_tools.web_search_enabled = ot.web_search_enabled;
      }
      if (typeof ot.reminders_enabled === "boolean") {
        this.config.owner_tools.reminders_enabled = ot.reminders_enabled;
      }
      if (typeof ot.url_reader_enabled === "boolean") {
        this.config.owner_tools.url_reader_enabled = ot.url_reader_enabled;
      }
      if (typeof ot.bangumi_enabled === "boolean") {
        this.config.owner_tools.bangumi_enabled = ot.bangumi_enabled;
      }
    }

    if (isObj(patch.debounce)) {
      const d = patch.debounce;
      checkNested("debounce", d, new Set(["window_ms", "max_wait_ms"]));
      if (typeof d.window_ms === "number" && Number.isFinite(d.window_ms)) {
        this.config.gateway.debounce_ms = clamp(Math.round(d.window_ms), 500, 15_000);
      }
      if (typeof d.max_wait_ms === "number" && Number.isFinite(d.max_wait_ms)) {
        this.config.gateway.max_window_ms = Math.max(
          this.config.gateway.debounce_ms,
          clamp(Math.round(d.max_wait_ms), 2000, 30_000),
        );
      }
      this.gateway.debounceQueue.updateWindow({
        debounceMs: this.config.gateway.debounce_ms,
        maxWindowMs: this.config.gateway.max_window_ms,
      });
    }

    if (isObj(patch.delivery)) {
      const dl = patch.delivery;
      checkNested("delivery", dl, new Set(["split_enabled", "delay_scale", "qq_face_enabled"]));
      if (typeof dl.split_enabled === "boolean") this.config.delivery.split_enabled = dl.split_enabled;
      if (typeof dl.delay_scale === "number" && Number.isFinite(dl.delay_scale)) {
        this.config.delivery.delay_scale = clamp(dl.delay_scale, 0, 2.0);
      }
      if (typeof dl.qq_face_enabled === "boolean") {
        this.config.delivery.qq_face_enabled = dl.qq_face_enabled;
      }
    }

    if (isObj(patch.stickers)) {
      const st = patch.stickers;
      checkNested("stickers", st, new Set(["enabled", "probability"]));
      if (typeof st.enabled === "boolean") this.config.stickers.enabled = st.enabled;
      if (typeof st.probability === "number" && Number.isFinite(st.probability)) {
        this.config.stickers.trigger_prob = clamp(st.probability, 0, 1);
      }
      this.stickerEngine.updateConfig({
        enabled: this.config.stickers.enabled,
        triggerProb: this.config.stickers.trigger_prob,
      });
    }

    if (isObj(patch.nightmare)) {
      const n = patch.nightmare;
      checkNested("nightmare", n, new Set(["prob_rel0", "prob_rel1", "prob_rel2"]));
      if (typeof n.prob_rel0 === "number" && Number.isFinite(n.prob_rel0)) {
        this.config.nightmare.prob_rel0 = clamp(n.prob_rel0, 0, 1);
      }
      if (typeof n.prob_rel1 === "number" && Number.isFinite(n.prob_rel1)) {
        this.config.nightmare.prob_rel1 = clamp(n.prob_rel1, 0, 1);
      }
      if (typeof n.prob_rel2 === "number" && Number.isFinite(n.prob_rel2)) {
        this.config.nightmare.prob_rel2 = clamp(n.prob_rel2, 0, 1);
      }
      this.nightmareValve.updateProbabilities({
        probRel0: this.config.nightmare.prob_rel0,
        probRel1: this.config.nightmare.prob_rel1,
        probRel2: this.config.nightmare.prob_rel2,
      });
    }

    if (isObj(patch.prompt)) {
      const pr = patch.prompt;
      checkNested("prompt", pr, new Set(["max_tokens", "recent_window_turns"]));
      if (typeof pr.max_tokens === "number" && Number.isFinite(pr.max_tokens)) {
        this.config.prompt.max_tokens = clamp(Math.round(pr.max_tokens), 3000, 12000);
      }
      if (typeof pr.recent_window_turns === "number" && Number.isFinite(pr.recent_window_turns)) {
        this.config.prompt.recent_window_turns = clamp(Math.round(pr.recent_window_turns), 6, 20);
      }
    }

    if (isObj(patch.sticky)) {
      const sk = patch.sticky;
      checkNested("sticky", sk, new Set(["default_turns"]));
      if (typeof sk.default_turns === "number" && Number.isFinite(sk.default_turns)) {
        this.config.sticky.default_turns = clamp(Math.round(sk.default_turns), 3, 10);
        this.stickyManager.setDefaultTurns(this.config.sticky.default_turns);
      }
    }

    if (isObj(patch.retrieval)) {
      const rt = patch.retrieval;
      checkNested("retrieval", rt, new Set(["lorebook_budget_tokens", "scene_top_k", "vector_enabled"]));
      if (typeof rt.lorebook_budget_tokens === "number" && Number.isFinite(rt.lorebook_budget_tokens)) {
        this.config.retrieval.lorebook_budget_tokens = clamp(Math.round(rt.lorebook_budget_tokens), 200, 800);
      }
      if (typeof rt.scene_top_k === "number" && Number.isFinite(rt.scene_top_k)) {
        this.config.retrieval.scene_top_k = clamp(Math.round(rt.scene_top_k), 1, 4);
      }
      if (typeof rt.vector_enabled === "boolean") {
        this.config.retrieval.vector_enabled = rt.vector_enabled;
      }
    }

    if (isObj(patch.diary)) {
      const di = patch.diary;
      checkNested(
        "diary",
        di,
        new Set([
          "auto_goodnight_enabled",
          "fallback_hour_cst",
          "min_turns_to_write",
          "min_turns_to_append",
          "include_setsuna_note",
        ]),
      );
      if (typeof di.auto_goodnight_enabled === "boolean") {
        this.config.diary.auto_goodnight_enabled = di.auto_goodnight_enabled;
      }
      if (typeof di.fallback_hour_cst === "number" && Number.isFinite(di.fallback_hour_cst)) {
        this.config.diary.fallback_hour_cst = clamp(Math.round(di.fallback_hour_cst), 0, 23);
      }
      if (typeof di.min_turns_to_write === "number" && Number.isFinite(di.min_turns_to_write)) {
        this.config.diary.min_turns = clamp(Math.round(di.min_turns_to_write), 1, 20);
      }
      if (typeof di.min_turns_to_append === "number" && Number.isFinite(di.min_turns_to_append)) {
        this.config.diary.append_min_turns = clamp(Math.round(di.min_turns_to_append), 1, 20);
      }
      if (typeof di.include_setsuna_note === "boolean") {
        this.config.diary.include_setsuna_note = di.include_setsuna_note;
      }
      this.diaryService.updateSettings({
        autoGoodnightEnabled: this.config.diary.auto_goodnight_enabled,
        fallbackHourCst: this.config.diary.fallback_hour_cst,
        minTurns: this.config.diary.min_turns,
        appendMinTurns: this.config.diary.append_min_turns,
        includeSetsunaNote: this.config.diary.include_setsuna_note,
      });
    }

    if (isObj(patch.phase4)) {
      const p4 = patch.phase4;
      checkNested(
        "phase4",
        p4,
        new Set([
          "enabled",
          "whitelist_groups",
          "group_daily_agy_limit",
          "wake_prefixes",
          "group_qa_enabled",
          "group_stickers_enabled",
          "group_nightmare_enabled",
          "group_rp_cooldown_sec",
          "group_qa_cooldown_sec",
          "group_context_messages",
        ]),
      );
      if (typeof p4.enabled === "boolean") this.config.phase4_enabled = p4.enabled;
      if (Array.isArray(p4.whitelist_groups)) {
        this.config.allowed_groups = p4.whitelist_groups
          .map((g) => String(g).trim())
          .filter((g) => /^\d{4,16}$/.test(g));
      }
      if (typeof p4.group_daily_agy_limit === "number" && Number.isFinite(p4.group_daily_agy_limit)) {
        this.config.group_daily_agy_limit = clamp(Math.round(p4.group_daily_agy_limit), 0, 5000);
      }
      if (Array.isArray(p4.wake_prefixes)) {
        const cleaned = p4.wake_prefixes
          .map((x) => String(x))
          .filter((x) => x.trim().length > 0 && x.length <= 20)
          .slice(0, 8);
        if (cleaned.length > 0) this.config.phase4.wake_prefixes = cleaned;
      }
      if (typeof p4.group_qa_enabled === "boolean") {
        this.config.phase4.group_qa_enabled = p4.group_qa_enabled;
      }
      if (typeof p4.group_stickers_enabled === "boolean") {
        this.config.phase4.group_stickers_enabled = p4.group_stickers_enabled;
      }
      if (typeof p4.group_nightmare_enabled === "boolean") {
        this.config.phase4.group_nightmare_enabled = p4.group_nightmare_enabled;
      }
      if (typeof p4.group_rp_cooldown_sec === "number" && Number.isFinite(p4.group_rp_cooldown_sec)) {
        this.config.phase4.group_rp_cooldown_sec = clamp(Math.round(p4.group_rp_cooldown_sec), 0, 120);
      }
      if (typeof p4.group_qa_cooldown_sec === "number" && Number.isFinite(p4.group_qa_cooldown_sec)) {
        this.config.phase4.group_qa_cooldown_sec = clamp(Math.round(p4.group_qa_cooldown_sec), 0, 120);
      }
      if (typeof p4.group_context_messages === "number" && Number.isFinite(p4.group_context_messages)) {
        this.config.phase4.group_context_messages = clamp(Math.round(p4.group_context_messages), 5, 40);
      }
      this.gateway.updateCooldowns({
        groupRpCooldownMs: this.config.phase4.group_rp_cooldown_sec * 1000,
        groupQaCooldownMs: this.config.phase4.group_qa_cooldown_sec * 1000,
      });
    }

    // 无损写回 config.yaml（仅更新白名单键，原样保留全部密钥/Token/TLS）
    if (fs.existsSync(this.configYamlPath)) {
      const doc = parseDocument(fs.readFileSync(this.configYamlPath, "utf8"));
      doc.setIn(["agy", "provider"], this.config.agy.provider);
      doc.setIn(["agy", "api_base_url"], this.config.agy.api_base_url);
      doc.setIn(["agy", "api_key_env"], this.config.agy.api_key_env);
      doc.setIn(["agy", "model"], this.config.agy.model);
      doc.setIn(["agy", "diary_model"], this.config.agy.diary_model);
      doc.setIn(["agy", "group_model"], this.config.agy.group_model);
      doc.setIn(["agy", "print_timeout_sec"], this.config.agy.print_timeout_sec);
      doc.setIn(["agy", "low_quota_alert_percent"], this.config.agy.low_quota_alert_percent);
      doc.setIn(["agy", "session_reuse_enabled"], this.config.agy.session_reuse_enabled);
      doc.setIn(["agy", "max_reuse_gap_minutes"], this.config.agy.max_reuse_gap_minutes);
      doc.setIn(["agy", "max_reuse_gap_ms"], this.config.agy.max_reuse_gap_ms);
      doc.setIn(["agy", "max_reuse_turns"], this.config.agy.max_reuse_turns);
      doc.setIn(["router", "base_url"], this.config.router.base_url);
      doc.setIn(["router", "model"], this.config.router.model);
      doc.setIn(["router", "timeout_ms"], this.config.router.timeout_ms);
      doc.setIn(["vision", "enabled"], this.config.vision.enabled);
      doc.setIn(["vision", "base_url"], this.config.vision.base_url);
      doc.setIn(["vision", "model"], this.config.vision.model);
      doc.setIn(["vision", "timeout_ms"], this.config.vision.timeout_ms);
      doc.setIn(["alerts", "edge_offline_minutes"], this.config.alerts.edge_offline_minutes);
      doc.setIn(["transport", "onebot_ws", "offline_alert_ms"], this.config.transport.onebot_ws.offline_alert_ms);
      doc.setIn(["postcheck", "forbid_haruki_in_private"], this.config.postcheck.forbid_haruki_in_private);
      doc.setIn(["persona", "custom_nickname"], this.config.persona.custom_nickname);
      doc.setIn(["persona", "private_extra_prompt"], this.config.persona.private_extra_prompt);
      doc.setIn(["persona", "group_extra_prompt"], this.config.persona.group_extra_prompt);
      doc.setIn(["persona", "evolution_enabled"], this.config.persona.evolution_enabled);
      doc.setIn(["persona", "evolution_mode"], this.config.persona.evolution_mode);
      doc.setIn(["owner_tools", "web_search_enabled"], this.config.owner_tools.web_search_enabled);
      doc.setIn(["owner_tools", "reminders_enabled"], this.config.owner_tools.reminders_enabled);
      doc.setIn(["owner_tools", "url_reader_enabled"], this.config.owner_tools.url_reader_enabled);
      doc.setIn(["owner_tools", "bangumi_enabled"], this.config.owner_tools.bangumi_enabled);
      doc.setIn(["gateway", "debounce_ms"], this.config.gateway.debounce_ms);
      doc.setIn(["gateway", "max_window_ms"], this.config.gateway.max_window_ms);
      doc.setIn(["delivery", "split_enabled"], this.config.delivery.split_enabled);
      doc.setIn(["delivery", "delay_scale"], this.config.delivery.delay_scale);
      doc.setIn(["delivery", "qq_face_enabled"], this.config.delivery.qq_face_enabled);
      doc.setIn(["stickers", "enabled"], this.config.stickers.enabled);
      doc.setIn(["stickers", "trigger_prob"], this.config.stickers.trigger_prob);
      doc.setIn(["nightmare", "prob_rel0"], this.config.nightmare.prob_rel0);
      doc.setIn(["nightmare", "prob_rel1"], this.config.nightmare.prob_rel1);
      doc.setIn(["nightmare", "prob_rel2"], this.config.nightmare.prob_rel2);
      doc.setIn(["prompt", "max_tokens"], this.config.prompt.max_tokens);
      doc.setIn(["prompt", "recent_window_turns"], this.config.prompt.recent_window_turns);
      doc.setIn(["sticky", "default_turns"], this.config.sticky.default_turns);
      doc.setIn(["retrieval", "lorebook_budget_tokens"], this.config.retrieval.lorebook_budget_tokens);
      doc.setIn(["retrieval", "scene_top_k"], this.config.retrieval.scene_top_k);
      doc.setIn(["retrieval", "vector_enabled"], this.config.retrieval.vector_enabled);
      doc.setIn(["diary", "auto_goodnight_enabled"], this.config.diary.auto_goodnight_enabled);
      doc.setIn(["diary", "fallback_hour_cst"], this.config.diary.fallback_hour_cst);
      doc.setIn(["diary", "min_turns"], this.config.diary.min_turns);
      doc.setIn(["diary", "append_min_turns"], this.config.diary.append_min_turns);
      doc.setIn(["diary", "include_setsuna_note"], this.config.diary.include_setsuna_note);
      doc.setIn(["phase4_enabled"], this.config.phase4_enabled);
      doc.setIn(["allowed_groups"], this.config.allowed_groups);
      doc.setIn(["group_daily_agy_limit"], this.config.group_daily_agy_limit);
      doc.setIn(["phase4", "wake_prefixes"], this.config.phase4.wake_prefixes);
      doc.setIn(["phase4", "group_qa_enabled"], this.config.phase4.group_qa_enabled);
      doc.setIn(["phase4", "group_stickers_enabled"], this.config.phase4.group_stickers_enabled);
      doc.setIn(["phase4", "group_nightmare_enabled"], this.config.phase4.group_nightmare_enabled);
      doc.setIn(["phase4", "group_rp_cooldown_sec"], this.config.phase4.group_rp_cooldown_sec);
      doc.setIn(["phase4", "group_qa_cooldown_sec"], this.config.phase4.group_qa_cooldown_sec);
      doc.setIn(["phase4", "group_context_messages"], this.config.phase4.group_context_messages);

      const tmpPath = `${this.configYamlPath}.tmp`;
      fs.writeFileSync(tmpPath, String(doc), { mode: 0o600 });
      fs.renameSync(tmpPath, this.configYamlPath);
      try {
        fs.chmodSync(this.configYamlPath, 0o600);
      } catch {
        // Windows 忽略 chmod
      }
    }

    return { settings: this.getSafeSettings(), ignoredKeys };
  }

  /**
   * App 备用聊天直通接口：与 QQ 共享同一 owner_private 大脑（联合路由、粘性槽、长时记忆、
   * 噩梦阀、网页读取、定时提醒、Bangumi、识图、表情包、长会话 --resume、后置校验、落库与压卡），
   * 但绕过 OneBot 推送，直接收集拆句后的回复气泡数组与可选表情包返回给 HTTP 调用方。
   * 同时支持 `/wa2 ...` 考据命令直通（保持考据物理隔离，不污染 rp_turns）。
   */
  public async handleDirectOwnerChat(
    input: DirectOwnerChatInput,
  ): Promise<DirectOwnerChatResult> {
    const nowMs = input.nowMs ?? this.now();
    const rawText = (input.text ?? "").trim();

    if (!input.imageBuffer && rawText) {
      const cmd = parseCommand(rawText);
      if (cmd?.kind === "wa2") {
        const qaRes = await this.qaHandler.answer({
          sessionKey: "owner",
          query: cmd.query || "请概述白色相簿2的核心时间线",
          useAgy: cmd.useAgy,
          recordQaTurn: false,
          nowMs,
        });
        return {
          replies: [qaRes.replyText],
          sticker: null,
          user_turn_id: 0,
          user_media_url: null,
          assistant_turn_ids: [],
          created_at: new Date(nowMs).toISOString(),
        };
      }
    }

    let mergedText = rawText;
    let hasMedia = false;
    let userMediaUrl: string | null = null;

    if (input.imageBuffer && input.imageBuffer.byteLength > 0) {
      userMediaUrl = this.saveChatMediaBuffer(input.imageBuffer, nowMs);
      const segments: Array<
        { type: "text"; text: string } | { type: "image"; data: Buffer; file?: string }
      > = [];
      if (rawText) {
        segments.push({ type: "text", text: rawText });
      }
      segments.push({
        type: "image",
        data: input.imageBuffer,
        file: input.imageMime ? `app_upload.${input.imageMime.split("/")[1] || "jpg"}` : "app_upload.jpg",
      });
      const processed = await this.mediaProcessor.process({
        messageId: `app_${nowMs}`,
        chatType: "private",
        userId: this.config.owner_qq,
        timestampMs: nowMs,
        segments,
      });
      mergedText = processed.text;
      hasMedia = processed.hasMedia;
    }

    const batch: MergedTurnBatch = {
      scope: "owner_private",
      sessionKey: "owner",
      userId: this.config.owner_qq,
      messages: [],
      mergedText,
      hasMedia,
      mediaUrl: userMediaUrl,
      isVoice: false,
      startedAtMs: nowMs,
      flushedAtMs: nowMs,
    };

    const res = await this.executeRpPipeline(batch, { deliverViaTransport: false, nowMs });
    return {
      replies: res.replies,
      sticker: res.sticker,
      user_turn_id: res.userTurnId ?? 0,
      user_media_url: res.userMediaUrl,
      assistant_turn_ids: res.assistantTurnIds,
      created_at: res.createdAt,
    };
  }

  private getChatMediaDir(): string | null {
    if (!this.config.state_db_path || this.config.state_db_path === ":memory:") {
      return null;
    }
    return path.join(path.dirname(this.config.state_db_path), "chat_media");
  }

  private detectImageExtFromBuffer(buf: Buffer): string {
    if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return ".png";
    }
    if (buf.length >= 3 && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) {
      return ".gif";
    }
    if (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
      return ".webp";
    }
    return ".jpg";
  }

  private saveChatMediaBuffer(buf: Buffer, nowMs: number): string | null {
    const dir = this.getChatMediaDir();
    if (!dir || buf.byteLength === 0 || buf.byteLength > 5 * 1024 * 1024) {
      return null;
    }
    try {
      fs.mkdirSync(dir, { recursive: true });
      const hash10 = crypto.createHash("sha256").update(buf).digest("hex").slice(0, 10);
      const ext = this.detectImageExtFromBuffer(buf);
      const filename = `${nowMs}_${hash10}${ext}`;
      const target = path.join(dir, filename);
      const tmp = `${target}.tmp`;
      fs.writeFileSync(tmp, buf);
      fs.renameSync(tmp, target);
      return `/api/v1/chat/media/${filename}`;
    } catch {
      return null;
    }
  }

  private async resolveAndPersistQqMediaUrl(
    batch: MergedTurnBatch,
    nowMs: number,
  ): Promise<string | null> {
    if (batch.mediaUrl) return batch.mediaUrl;
    if (!batch.hasMedia || batch.scope !== "owner_private") return null;

    for (const pm of batch.messages) {
      for (const seg of pm.original.segments) {
        if (seg.type !== "image" && seg.type !== "mface") continue;
        if (seg.data && seg.data.byteLength > 0) {
          return this.saveChatMediaBuffer(seg.data, nowMs);
        }
        if (seg.url && /^https?:\/\//i.test(seg.url)) {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 8_000);
          try {
            const res = await fetch(seg.url, { signal: controller.signal });
            if (res.ok) {
              const arr = await res.arrayBuffer();
              const buf = Buffer.from(arr);
              if (buf.byteLength > 0 && buf.byteLength <= 5 * 1024 * 1024) {
                return this.saveChatMediaBuffer(buf, nowMs);
              }
            }
          } catch {
            // 下载失败不阻塞 QQ 对话
          } finally {
            clearTimeout(timer);
          }
        }
      }
    }
    return null;
  }

  /**
   * 完整单轮 RP 流水线：
   * 8 项路由 -> 粘性槽/知识库双轨检索 -> 噩梦阀 -> 受控联网/提醒 ->
   * 8 区块 Prompt 预算 -> agy 调用/会话复用/降级 B -> 去名硬拦网 ->
   * 情绪变速拆句 + RP 专属表情包 -> 落库 + 审计日志 + 异步压卡 + 晚安伪日记。
   */
  public async processRpBatch(batch: MergedTurnBatch): Promise<void> {
    await this.executeRpPipeline(batch, { deliverViaTransport: true });
  }

  private async executeRpPipeline(
    batch: MergedTurnBatch,
    opts: { deliverViaTransport: boolean; nowMs?: number },
  ): Promise<{
    replies: string[];
    sticker: { filename: string; url: string } | null;
    userTurnId: number | null;
    userMediaUrl: string | null;
    assistantTurnIds: number[];
    createdAt: string;
  }> {
    const nowMs = opts.nowMs ?? this.now();
    const logicDate = getLogicDate(nowMs);
    const isGroupRp = batch.scope === "group_rp";
    const groupId = batch.groupId ?? "";
    const prevMsgMsStr = isGroupRp ? undefined : this.stateDb.getKv(KV_LAST_USER_MSG_MS);
    const lastMessageMs = prevMsgMsStr ? Number(prevMsgMsStr) : null;

    // 红线隐私物理隔离：group_rp 绝不读取 owner_private 的 rp_turns / facts / memory_cards / diaries！
    const recentTurns = isGroupRp ? [] : this.stateDb.getRecentRpTurns(batch.scope, 24);
    const stickyScope = isGroupRp ? `group_rp:${groupId}` : batch.scope;
    const stickyTitles = this.stickyManager.getActiveTitles(stickyScope);

    // 群聊读取双层群记忆 + 纯净化 RingBuffer 最近 group_context_messages 条普通群聊前情
    const groupRecentEntries =
      isGroupRp && groupId
        ? this.gateway.groupRingBuffer.getRecent(groupId, this.config.phase4.group_context_messages)
        : [];
    const groupRecentLines = groupRecentEntries.map(
      (e) => `${e.nickname || `群友${e.userId.slice(-4)}`}: ${e.text}`,
    );
    const groupMemRow = isGroupRp && groupId ? this.stateDb.getGroupMemory(groupId) : undefined;
    const memberMemRow =
      isGroupRp && groupId
        ? this.stateDb.getGroupMemberMemory(groupId, batch.userId)
        : undefined;

    // 1. DeepSeek 8 项联合路由
    const routeRes = await this.router.route({
      scope: batch.scope,
      recentTurns: isGroupRp
        ? groupRecentLines.slice(-8).map((line) => ({ role: "user" as const, content: line }))
        : recentTurns.slice(-10).map((t) => ({
            role: t.role === "assistant" ? "assistant" : "user",
            content: t.content,
          })),
      currentMessage: batch.mergedText,
      stickySlotTitles: stickyTitles,
      nowMs,
    });
    const decision = routeRes.decision;

    // 2. 话题切换清粘性槽
    if (decision.topic_shifted) {
      this.stickyManager.clear(stickyScope);
    }

    // 3. 只读知识库检索（RP 模式硬前置 L1_REALITY）
    const recentTexts = isGroupRp
      ? [...groupRecentLines.slice(-4), batch.mergedText]
      : [...recentTurns.slice(-4).map((t) => t.content), batch.mergedText];
    const lorebookHits = this.kbReader.scanLorebook(
      recentTexts,
      ["L1_REALITY"],
      1,
      this.config.retrieval.lorebook_budget_tokens,
    );
    const sceneHits = decision.need_scene_rag
      ? this.kbReader.searchRealityScenes(
          decision.search_keywords.length > 0 ? decision.search_keywords : [batch.mergedText],
          null,
          this.config.retrieval.scene_top_k,
        )
      : [];

    // 更新粘性槽并执行 3 场景 + 4 世界书容量硬上限
    const stickyInputs = [
      ...lorebookHits.map((lb) => ({
        slot_type: "lorebook" as const,
        ref_id: lb.entry_id,
        title: lb.title,
        content: lb.content,
        priority: lb.priority,
        sticky_turns: lb.sticky_turns,
      })),
      ...sceneHits.map((sc, idx) => ({
        slot_type: "scene" as const,
        ref_id: sc.chunk_id,
        title: `${sc.date_label} ${sc.location}`,
        content: sc.summary,
        priority: 80 - idx * 5,
      })),
    ];
    const { active: activeStickySlots } = this.stickyManager.upsertAndEnforceCap(
      stickyScope,
      stickyInputs,
    );

    // 4. 无硬锁分级噩梦阀（私聊默认启用；群聊受 phase4.group_nightmare_enabled 控制）
    const allowNightmare = !isGroupRp || this.config.phase4.group_nightmare_enabled;
    const nightmareRes = !allowNightmare
      ? { triggered: false, probability: 0, blockedByAntiStreak: false, fragment: null }
      : this.nightmareValve.evaluate({
          relevance: decision.nightmare_relevance,
          directInquiry: decision.direct_nightmare_inquiry,
          userText: batch.mergedText,
          keywords: decision.search_keywords,
        });

    // 5. Owner 私聊专属：受控联网 + 自动读网页（100% 仅限 owner_private，原文用完即焚）+ 持久化提醒操作
    const webReference =
      !isGroupRp &&
      this.config.owner_tools.web_search_enabled &&
      decision.need_web_search &&
      decision.web_query
        ? await this.webSearch.fetchReference(batch.scope, decision.web_query)
        : null;
    const urlReadRes =
      !isGroupRp && this.config.owner_tools.url_reader_enabled
        ? await this.urlReader.readUrlsForTurn(batch.scope, batch.mergedText)
        : { reference: null, results: [] };
    const urlReference = urlReadRes.reference;
    const reminderOutcome =
      !isGroupRp && this.config.owner_tools.reminders_enabled
        ? this.reminderService.handleAction(batch.scope, decision.reminder_action, nowMs)
        : { handled: false, promptHint: null };
    const bangumiOutcome =
      !isGroupRp && this.config.owner_tools.bangumi_enabled
        ? await this.bangumiService.handleAction(
            batch.scope,
            decision.bangumi_action,
            batch.mergedText,
            nowMs,
          )
        : { handled: false, promptHint: null };
    const ownerCapabilities = isGroupRp ? null : this.buildOwnerCapabilitiesLine();

    // 6. 采样去春希版雪菜口语 Few-Shot
    const styleLines = this.kbReader.sampleStyleLines(decision.target_emotion, null, 3);

    // 6.5 长周期会话满轮自动压缩换档：若同会话已满 max_reuse_turns，先压卡再开干净新会话
    if (!isGroupRp) {
      const reusePrecheck = this.agyClient.shouldReuseSession(nowMs);
      if (reusePrecheck.hitTurnLimit) {
        await this.compactAndResetAgySession("owner_private");
      }
    }

    // 7. 构造 8 区块完整 Prompt（<= 8,000 Tokens）与轻量增量 Prompt（用于 --resume）
    // 双轨私人记忆（100% 仅限 owner_private；group_rp 强制空数组，绝不读任何 Owner 表）
    const ownerProfileFacts = isGroupRp ? [] : this.stateDb.listProfileFacts(18);
    const ownerRecentCards = isGroupRp ? [] : this.stateDb.getRecentMemoryCards(4);
    const recalledMemories: RecalledMemoryItem[] = [];
    if (!isGroupRp) {
      const msgTokens = batch.mergedText
        .split(/[\s,，。！？!?、；;：:"'“”‘’()（）【】\[\]《》<>\/\\|]+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 2 && s.length <= 16)
        .slice(0, 6);
      const recallKeywords = [...decision.search_keywords, ...msgTokens];
      const recentIds = ownerRecentCards.map((c) => c.card_id);
      const hitCards = this.stateDb.searchMemoryCards(recallKeywords, {
        excludeIds: recentIds,
        limit: 3,
      });
      const hitDiaries = this.stateDb.searchDiaries(recallKeywords, {
        excludeDates: [logicDate],
        limit: 2,
      });
      const seenDates = new Set<string>();
      for (const c of hitCards) {
        if (recalledMemories.length >= 3) break;
        recalledMemories.push({
          logic_date: c.logic_date,
          text: c.summary,
          source: "card",
        });
        seenDates.add(c.logic_date);
      }
      for (const d of hitDiaries) {
        if (recalledMemories.length >= 3) break;
        if (seenDates.has(d.logic_date)) continue;
        const snippet = extractPureDiaryDraft(d.content_md).replace(/\s+/g, " ").trim().slice(0, 140);
        if (!snippet) continue;
        recalledMemories.push({
          logic_date: d.logic_date,
          text: snippet,
          source: "diary",
        });
        seenDates.add(d.logic_date);
      }
    }

    const builtFull = buildFullPrompt({
      scope: batch.scope,
      nowMs,
      lastMessageMs,
      currentUserMessage: isGroupRp
        ? `${batch.nickname || `群友${batch.userId.slice(-4)}`}: ${batch.mergedText}`
        : batch.mergedText,
      targetEmotion: decision.target_emotion,
      canonAnchors: this.kbReader.getCanonAnchors(),
      profileFacts: ownerProfileFacts,
      memoryCards: ownerRecentCards,
      recalledMemories,
      groupContext: isGroupRp
        ? {
            groupSummary: groupMemRow?.summary,
            memberNickname: memberMemRow?.nickname || batch.nickname,
            memberProfile: memberMemRow?.profile_text,
            recentGroupChat: groupRecentLines,
          }
        : undefined,
      lorebookEntries: lorebookHits,
      scenes: sceneHits,
      stickySlots: activeStickySlots,
      nightmareFragment: nightmareRes.fragment,
      styleLines,
      recentTurns,
      webReference,
      urlReference,
      reminderHint: reminderOutcome.promptHint,
      bangumiHint: bangumiOutcome.promptHint,
      ownerCapabilities,
      isVoice: batch.isVoice,
      maxTokens: this.config.prompt.max_tokens,
      recentWindowTurns: this.config.prompt.recent_window_turns,
      customNickname: this.config.persona.custom_nickname,
      privateExtraPrompt: this.config.persona.private_extra_prompt,
      groupExtraPrompt: this.config.persona.group_extra_prompt,
      evolutionNotes:
        isGroupRp || !this.config.persona.evolution_enabled
          ? []
          : this.stateDb.listEvolutionNotes("active").slice(0, 15),
      forbidHarukiInPrivate: this.config.postcheck.forbid_haruki_in_private,
    });

    const builtDelta = buildDeltaPrompt({
      scope: batch.scope,
      nowMs,
      lastMessageMs,
      currentUserMessage: batch.mergedText,
      targetEmotion: decision.target_emotion,
      newLorebookEntries: lorebookHits,
      newScenes: sceneHits,
      recalledMemories,
      nightmareFragment: nightmareRes.fragment,
      webReference,
      urlReference,
      reminderHint: reminderOutcome.promptHint,
      bangumiHint: bangumiOutcome.promptHint,
      ownerCapabilities,
      isVoice: batch.isVoice,
    });

    // 8. 调用 agy（群聊检查每日 agy 硬上限，超限自动无缝降级 DeepSeek，绝不消耗 Owner 额度）
    let gen: Awaited<ReturnType<AgyClient["generate"]>>;
    const groupDailyKey = `group_agy_used:${logicDate}`;
    const groupDailyUsed = isGroupRp ? Number(this.stateDb.getKv(groupDailyKey) ?? "0") : 0;

    if (isGroupRp && groupDailyUsed >= this.config.group_daily_agy_limit) {
      const t0 = performance.now();
      const fbText = await this.fallbackClient.completeText(builtFull.prompt, {
        taskType: "fallback",
        scope: batch.scope,
      });
      gen = {
        text: fbText || "嗯……大家聊得好热闹呀！",
        model: "deepseek-group-limit-fallback",
        usedResume: false,
        sessionId: null,
        usedFallback: true,
        fallbackReason: `group_daily_agy_limit_reached(${groupDailyUsed}/${this.config.group_daily_agy_limit})`,
        durationMs: performance.now() - t0,
      };
    } else {
      const activeModel = isGroupRp ? this.config.agy.group_model : this.config.agy.model;
      gen = await this.agyClient.generate({
        prompt: builtFull.prompt,
        deltaPrompt: builtDelta.prompt,
        model: activeModel,
        topicShifted: decision.topic_shifted,
        allowSessionReuse: !isGroupRp,
        nowMs,
        traceMeta: {
          taskType: isGroupRp ? "group_rp" : "private_rp",
          scope: batch.scope,
        },
      });
      if (isGroupRp && !gen.usedFallback) {
        this.stateDb.setKv(groupDailyKey, String(groupDailyUsed + 1));
      }
    }

    // 9. 后置分作用域去“春希”硬拦网 + 去机味清洗（私聊受 postcheck.forbid_haruki_in_private 控制）
    const checked = await runPostCheck({
      text: gen.text,
      scope: batch.scope,
      forbidHarukiInPrivate: this.config.postcheck.forbid_haruki_in_private,
      rewriteClient: this.rewriteClient,
    });
    if (!isGroupRp && checked.triggeredHarukiRewrite) {
      this.agyClient.markLastTurnDirty();
    }

    // 10. 情绪变速拆句 + RP 专属表情包
    const deliveryPlan = planDeliveryBubbles({
      text: checked.text,
      targetEmotion: decision.target_emotion,
      isNightmare: nightmareRes.triggered,
      splitEnabled: this.config.delivery.split_enabled,
      rng: this.pacerRng,
    });

    const allowSticker = !isGroupRp || this.config.phase4.group_stickers_enabled;
    const sticker = allowSticker
      ? this.stickerEngine.pickSticker({
          isRp: true,
          targetEmotion: decision.target_emotion,
          replyText: checked.text,
          isNightmare: nightmareRes.triggered,
        })
      : null;

    // 发送气泡（群 RP 自动携带 replyToMessageId，如无则 @提问者，并记录 sentMessageTypes = 'rp'）
    const effectiveDelayScale = this.deliveryDelayScale * this.config.delivery.delay_scale;
    const chatType = isGroupRp ? "group" : "private";
    if (opts.deliverViaTransport) {
      for (let i = 0; i < deliveryPlan.bubbles.length; i += 1) {
        const bubble = deliveryPlan.bubbles[i];
        if (bubble.delayMs > 0 && effectiveDelayScale > 0) {
          await sleep(Math.round(bubble.delayMs * effectiveDelayScale));
        }
        const sentId = await this.transport.sendMessage({
          chatType,
          userId: batch.userId,
          groupId: batch.groupId,
          replyToMessageId: isGroupRp && i === 0 ? batch.replyToMessageId : undefined,
          atUserId: isGroupRp && i === 0 && !batch.replyToMessageId ? batch.userId : undefined,
          text: bubble.text,
          isRp: true,
        });
        if (isGroupRp) {
          this.gateway.recordSentMessage(sentId, "rp");
        }
      }

      if (sticker) {
        const sentStId = await this.transport.sendMessage({
          chatType,
          userId: batch.userId,
          groupId: batch.groupId,
          text: sticker.mockDisplayText,
          stickerFile: sticker.filePath,
          stickerName: sticker.fileName,
          isRp: true,
        });
        if (isGroupRp) {
          this.gateway.recordSentMessage(sentStId, "rp");
        }
      }

      // 若 agy 故障且未超过 1 小时告警限频，仅在 owner_private 补发系统告警
      if (gen.ownerAlert && !isGroupRp) {
        await this.transport.sendMessage({
          chatType: "private",
          userId: this.config.owner_qq,
          text: gen.ownerAlert,
          isRp: false,
        });
      }
    }

    // 11. 落库：owner_private 写 rp_turns；group_rp 仅更新双层群记忆与 RingBuffer（绝不碰 Owner 表！）
    let userTurnId: number | null = null;
    let persistedUserMediaUrl: string | null = null;
    const assistantTurnIds: number[] = [];
    const createdAtIso = new Date(nowMs).toISOString();
    if (!isGroupRp) {
      persistedUserMediaUrl = await this.resolveAndPersistQqMediaUrl(batch, nowMs);
      userTurnId = this.stateDb.insertRpTurn({
        scope: batch.scope,
        logic_date: logicDate,
        role: "user",
        content: batch.mergedText,
        has_media: batch.hasMedia,
        media_url: persistedUserMediaUrl,
        created_at: createdAtIso,
      });
      const assistantTurnId = this.stateDb.insertRpTurn({
        scope: batch.scope,
        logic_date: logicDate,
        role: "assistant",
        content: checked.text,
        has_media: Boolean(sticker),
        created_at: new Date(nowMs + 1).toISOString(),
      });
      assistantTurnIds.push(assistantTurnId);
      this.stateDb.setKv(KV_LAST_USER_MSG_MS, String(nowMs));
    } else if (groupId) {
      this.gateway.groupRingBuffer.push(groupId, {
        messageId: `bot_rp_${nowMs}`,
        userId: "bot",
        nickname: "雪菜",
        text: checked.text,
        timestampMs: nowMs + 1,
      });
      await this.groupMemoryService.recordGroupInteraction({
        groupId,
        userId: batch.userId,
        nickname: batch.nickname,
        userText: batch.mergedText,
        assistantText: checked.text,
        recentLines: groupRecentLines,
        nowMs,
      });
    }

    // 12. 粘性槽轮次衰减
    this.stickyManager.decayTurn(stickyScope);

    // 13. 每轮完整审计日志落盘 + 30 天滚动清理
    this.stateDb.insertAuditLog({
      scope: batch.scope,
      turn_id: userTurnId,
      created_at: new Date(nowMs).toISOString(),
      payload: {
        hit_lorebook_ids: lorebookHits.map((l) => l.entry_id),
        hit_scene_ids: sceneHits.map((s) => s.chunk_id),
        sticky_snapshot: activeStickySlots.map((s) => ({
          key: s.slot_key,
          turns: s.remaining_turns,
        })),
        nightmare: {
          relevance: decision.nightmare_relevance,
          triggered: nightmareRes.triggered,
          chunk_id: nightmareRes.fragment?.chunk_id ?? null,
        },
        tokens: {
          total_full: builtFull.totalTokens,
          total_delta: builtDelta.totalTokens,
          blocks: builtFull.blockTokens,
        },
        haruki_rewrite: checked.triggeredHarukiRewrite,
        agy: {
          model: gen.model,
          used_resume: gen.usedResume,
          duration_ms: Math.round(gen.durationMs),
          used_fallback: gen.usedFallback,
          fallback_reason: gen.fallbackReason ?? null,
        },
        delivery: {
          tier: deliveryPlan.tier,
          bubble_count: deliveryPlan.bubbles.length,
          sticker: sticker?.fileName ?? null,
        },
      },
    });
    this.stateDb.pruneOldAuditLogs(nowMs, this.config.audit.retention_days);

    // 14. 滑动窗口压卡（>12 轮自动压缩旧对话为 rp_memory_cards）+ 每周异步整理长期画像
    if (batch.scope === "owner_private") {
      await this.memoryCompressor.compressIfNeeded(batch.scope, nowMs);
      void this.memoryCompressor.consolidateProfileFactsIfNeeded(nowMs).catch(() => {});
      void this.personaEvolutionService.evolveIfNeeded(nowMs).catch(() => {});
    }

    // 15. 晚安意图触发每日伪日记
    if (batch.scope === "owner_private" && decision.is_goodnight_intent) {
      await this.diaryService.trigger("goodnight", {
        logicDate,
        nowMs,
        hasNightmare: nightmareRes.triggered,
      });
    }

    return {
      replies: deliveryPlan.bubbles.map((b) => b.text),
      sticker: sticker
        ? {
            filename: sticker.fileName,
            url: `/api/v1/stickers/file/${encodeURIComponent(sticker.fileName)}`,
          }
        : null,
      userTurnId,
      userMediaUrl: persistedUserMediaUrl,
      assistantTurnIds,
      createdAt: createdAtIso,
    };
  }

  private async handleCommand(event: {
    scope: string;
    sessionKey: string;
    command:
      | { kind: "wa2"; query: string; useAgy: boolean }
      | { kind: "qa"; action: "on" | "off" }
      | { kind: "diary_now" }
      | { kind: "status" }
      | { kind: "reset_sticky" };
    message: {
      original: { chatType: "private" | "group"; userId: string; groupId?: string; messageId?: string };
    };
  }): Promise<void> {
    const isGroup = event.message.original.chatType === "group";
    const replyTarget = {
      chatType: event.message.original.chatType,
      userId: event.message.original.userId,
      groupId: event.message.original.groupId,
      replyToMessageId: isGroup ? event.message.original.messageId : undefined,
      isRp: false, // 指令与考据严禁触发表情包
    };

    if (event.command.kind === "wa2") {
      // 群聊强制走 DeepSeek（useAgy=false，0 消耗 agy 配额），且落 qa_turns 支持后续引用追问
      const qaRes = await this.qaHandler.answer({
        sessionKey: event.sessionKey,
        query: event.command.query || "请概述白色相簿2的核心时间线",
        useAgy: isGroup ? false : event.command.useAgy,
        recordQaTurn: isGroup,
        nowMs: this.now(),
      });
      const sentId = await this.transport.sendMessage({ ...replyTarget, text: qaRes.replyText });
      if (isGroup) {
        this.gateway.recordSentMessage(sentId, "qa");
      }
      return;
    }

    if (event.command.kind === "qa") {
      const msg =
        event.command.action === "on"
          ? "[考据] 已进入多轮上帝视角考据模式（15 分钟无消息自动回退雪菜 RP，输入 /qa off 可立即退出）。"
          : "[考据] 已退出考据模式并清理临时记录，回到日常聊天。";
      await this.transport.sendMessage({ ...replyTarget, text: msg });
      return;
    }

    if (event.command.kind === "diary_now") {
      const res = await this.diaryService.trigger("manual", { nowMs: this.now() });
      const text =
        res.action === "created"
          ? `[日记] 已生成 ${res.logicDate} 雪菜日记（${res.filePath}）。`
          : res.action === "appended"
            ? `[日记] 已在 ${res.logicDate} 日记末尾追加【深夜补记】（${res.filePath}）。`
            : `[日记] 未生成（${res.reason ?? "skipped"}）。`;
      await this.transport.sendMessage({ ...replyTarget, text });
      return;
    }

    if (event.command.kind === "reset_sticky") {
      const cleared = this.stickyManager.clear(event.scope);
      await this.transport.sendMessage({
        ...replyTarget,
        text: `[status] 已清空 ${cleared} 条粘性槽记忆。`,
      });
      return;
    }

    if (event.command.kind === "status") {
      const st = this.transport.getStatus();
      const slots = this.stickyManager.getActiveSlots("owner_private").length;
      const cards = this.stateDb.getRecentMemoryCards(100).length;
      await this.transport.sendMessage({
        ...replyTarget,
        text: `[status] transport=${st.mode}(running=${st.running}) kb_scenes=${this.kbReader.stats.sceneVectorsCount} sticky_slots=${slots} memory_cards=${cards}`,
      });
    }
  }
}
