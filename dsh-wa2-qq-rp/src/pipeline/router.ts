import type { PromptTraceInput } from "../db/stateDb.js";
import type { BangumiAction, MessageScope, ReminderAction, RouterDecision } from "../types.js";
import { formatBeijingFull } from "../utils/time.js";

export interface RouterTurnMessage {
  role: "user" | "assistant";
  content: string;
}

export interface RouterInput {
  scope: MessageScope;
  recentTurns: RouterTurnMessage[]; // 最近 5 轮对话
  currentMessage: string;
  stickySlotTitles: string[];
  nowMs?: number;
}

export interface RouterLlmClient {
  completeJson(systemPrompt: string, userPrompt: string): Promise<string>;
}

export interface OpenAiCompatRouterOptions {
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

export class OpenAiCompatRouterClient implements RouterLlmClient {
  private readonly options: OpenAiCompatRouterOptions;

  constructor(options: OpenAiCompatRouterOptions) {
    this.options = options;
  }

  private emitTrace(trace: PromptTraceInput): void {
    if (!this.options.onPromptTrace) return;
    try {
      this.options.onPromptTrace(trace);
    } catch {
      // ignore
    }
  }

  public async completeJson(systemPrompt: string, userPrompt: string): Promise<string> {
    const t0 = performance.now();
    const cfg = this.options.getConfig ? this.options.getConfig() : this.options;
    const apiKey =
      cfg.apiKey?.trim() ||
      (cfg.apiKeyEnv ? (process.env[cfg.apiKeyEnv] ?? "").trim() : "");
    if (!apiKey) {
      const errMsg = `Router API key missing (env: ${cfg.apiKeyEnv ?? "DEEPSEEK_API_KEY"})`;
      this.emitTrace({
        channel: "router",
        task_type: "router_intent",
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
    const timer = setTimeout(() => controller.abort(), cfg.timeoutMs ?? 15000);
    const fetchImpl = this.options.fetchImpl ?? fetch;
    try {
      const url = `${cfg.baseUrl.replace(/\/+$/, "")}/chat/completions`;
      const res = await fetchImpl(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: cfg.model,
          temperature: 0.1,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new Error(`Router HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = data.choices?.[0]?.message?.content ?? "{}";
      this.emitTrace({
        channel: "router",
        task_type: "router_intent",
        model: cfg.model,
        system_prompt: systemPrompt,
        user_prompt: userPrompt,
        response_text: content,
        duration_ms: Math.round(performance.now() - t0),
        ok: true,
      });
      return content;
    } catch (err) {
      this.emitTrace({
        channel: "router",
        task_type: "router_intent",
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
}

export const ROUTER_SYSTEM_PROMPT = `你是小木曾雪菜 QQ RP 机器人的前置联合路由器。
请根据最近对话、当前消息与当前粘性槽标题，一次性输出严格 JSON（不要输出任何额外文字）：
{
  "need_scene_rag": boolean,
  "search_keywords": string[],       // 3-6 个简短中文关键词
  "semantic_query": string,          // 用于向量检索的语义查询句
  "topic_shifted": boolean,          // 话题是否明显偏离当前粘性槽
  "is_goodnight_intent": boolean,    // 对方是否有晚安/道别睡觉意图
  "nightmare_relevance": 0 | 1 | 2,  // 0=无关闲聊, 1=轻微触及过往伤痛/雪/机场/背叛, 2=强相关或直接提及噩梦
  "direct_nightmare_inquiry": boolean, // 是否直接追问雪菜的噩梦/坏梦内容
  "target_emotion": string,          // 如：日常/温馨/悲伤/隐忍/不安/幸福/暧昧/搞笑/紧张/释然/决意
  "need_web_search": boolean,        // 仅 owner_private 生效：当对方聊到新发布的 AI 模型/软件/产品/硬件、近期热点事件、B 站热门新梗、最新番剧资讯、实时新闻、天气或未知新名词（如“最新的可灵4.5”“刚发布的XX”“今天天气怎么样”），即使没明说“帮我搜一下”，也应积极设为 true
  "web_query": string,               // need_web_search=true 时生成精准简洁的中文/英文搜索词
  "reminder_action": {
    // 仅 owner_private 生效；所有时间默认北京时间（Asia/Shanghai），绝不因未说明时区而标 ambiguous=true；
    // 请结合 current_beijing_time 尽量直接换算为标准 "YYYY-MM-DD HH:mm"；
    // 用户说“提前一两天”“明天提醒我”“下周挑个时间”“大概那时候就行”等弹性时间时，主动挑选合理默认时间直接落库（泛指某天/上午默认 09:00，晚上默认 20:00，提前一两天默认目标日前 1-2 天的 09:00）并将 ambiguous 设为 false；
    // 仅当连大概哪天都完全无法推断时才设 ambiguous=true；
    // 隐式查询安排：只要用户询问“今天/明天/周末有什么安排”“我有没有忘了什么事”“之前让你提醒我啥来着”等，触发 type="list"；
    // 取消/删除提醒：只要用户表达“取消/删掉/不用提醒了/别提醒我了/这件事已经办完了不用再提醒/把XX提醒去掉”等意图，触发 type="cancel"；
    //   cancel 时 text 仅填最核心的 2-4 字关键词或编号（如 "选课"、"#3"，不要填“25号早上9点提醒我选课”这种长句）；若明确说“取消全部/所有提醒”，text 填 "ALL"。
    "type": "none" | "create" | "list" | "cancel",
    "text": string,
    "time_expr": string,
    "ambiguous": boolean
  },
  "bangumi_action": {
    // 仅 owner_private 生效；
    // 隐式触发选番/查更新：只要用户表达选番、找番看、下饭看什么、询问新番有没有更新、还有什么番没看（如“一会去吃饭，我可以看什么番呢”“今天有啥更新”“挑一部下饭番”“最近还能看啥”），即使完全没提“Bangumi”或“追番列表”，也必须触发 type="list_watching"；
    // 提到“看完 XX 了 / 刚看完 / 帮我点一下”时触发 mark_episode（未明说具体集数时 episode_start 与 episode_end 必须留空/不填，绝不强填 1，由后端自动标下一集未看正篇）；
    // 若用户询问“Bangumi 连上了吗 / 绑定了吗”等连通性问句，可保持 none（自然回答）或按需触发 list_watching。
    "type": "none" | "mark_episode" | "update_collection" | "list_watching" | "get_progress" | "search_subject",
    "title": string,
    "subject_type": "anime" | "book" | "game" | "music" | "real",
    "episode_start": number,
    "episode_end": number,
    "collection_status": "wish" | "collect" | "doing" | "on_hold" | "dropped",
    "rate": number,
    "comment": string,
    "confirm_choice": number
  }
}`;

export function createDefaultRouterDecision(currentMessage = ""): RouterDecision {
  return {
    need_scene_rag: false,
    search_keywords: [],
    semantic_query: currentMessage.trim().slice(0, 120),
    topic_shifted: false,
    is_goodnight_intent: false,
    nightmare_relevance: 0,
    direct_nightmare_inquiry: false,
    target_emotion: "日常",
    need_web_search: false,
    web_query: "",
    reminder_action: { type: "none" },
    bangumi_action: { type: "none" },
  };
}

function stripJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

function normalizeReminderAction(raw: unknown): ReminderAction {
  if (typeof raw !== "object" || raw === null) {
    return { type: "none" };
  }
  const obj = raw as Record<string, unknown>;
  const t = obj.type;
  const validType: ReminderAction["type"] =
    t === "create" || t === "list" || t === "cancel" ? t : "none";
  if (validType === "none") return { type: "none" };
  return {
    type: validType,
    text: typeof obj.text === "string" ? obj.text.trim() : undefined,
    time_expr: typeof obj.time_expr === "string" ? obj.time_expr.trim() : undefined,
    ambiguous: typeof obj.ambiguous === "boolean" ? obj.ambiguous : undefined,
  };
}

function normalizeBangumiAction(raw: unknown): BangumiAction {
  if (typeof raw !== "object" || raw === null) {
    return { type: "none" };
  }
  const obj = raw as Record<string, unknown>;
  const t = obj.type;
  const validType: BangumiAction["type"] =
    t === "mark_episode" ||
    t === "update_collection" ||
    t === "list_watching" ||
    t === "get_progress" ||
    t === "search_subject"
      ? t
      : "none";

  const rawChoice = Number(obj.confirm_choice);
  const confirmChoice =
    Number.isInteger(rawChoice) && rawChoice >= 1 && rawChoice <= 3 ? rawChoice : undefined;

  if (validType === "none" && confirmChoice === undefined) {
    return { type: "none" };
  }

  const st = obj.subject_type;
  const subjectType: BangumiAction["subject_type"] =
    st === "anime" || st === "book" || st === "game" || st === "music" || st === "real"
      ? st
      : "anime";

  const epStartRaw = Number(obj.episode_start);
  const epEndRaw = Number(obj.episode_end);
  const episodeStart = Number.isFinite(epStartRaw) && epStartRaw > 0 ? epStartRaw : undefined;
  const episodeEnd = Number.isFinite(epEndRaw) && epEndRaw > 0 ? epEndRaw : undefined;

  const cs = obj.collection_status;
  const collectionStatus: BangumiAction["collection_status"] =
    cs === "wish" || cs === "collect" || cs === "doing" || cs === "on_hold" || cs === "dropped"
      ? cs
      : undefined;

  const rateRaw = Number(obj.rate);
  const rate =
    Number.isFinite(rateRaw) && rateRaw >= 1 && rateRaw <= 10 ? Math.round(rateRaw) : undefined;

  const title = typeof obj.title === "string" && obj.title.trim() ? obj.title.trim().slice(0, 120) : undefined;
  const comment =
    typeof obj.comment === "string" && obj.comment.trim() ? obj.comment.trim().slice(0, 400) : undefined;

  return {
    type: validType,
    title,
    subject_type: subjectType,
    episode_start: episodeStart,
    episode_end: episodeEnd,
    collection_status: collectionStatus,
    rate,
    comment,
    confirm_choice: confirmChoice,
  };
}

export function validateRouterDecision(
  rawObj: unknown,
  scope: MessageScope,
  fallbackMessage = "",
): RouterDecision {
  const defaults = createDefaultRouterDecision(fallbackMessage);
  if (typeof rawObj !== "object" || rawObj === null || Array.isArray(rawObj)) {
    return defaults;
  }
  const o = rawObj as Record<string, unknown>;

  const rawKeywords = Array.isArray(o.search_keywords)
    ? o.search_keywords
        .filter((k): k is string => typeof k === "string" && k.trim().length > 0)
        .map((k) => k.trim())
        .slice(0, 6)
    : [];

  const relNum = Number(o.nightmare_relevance);
  const nightmareRelevance: 0 | 1 | 2 =
    relNum === 2 ? 2 : relNum === 1 ? 1 : 0;

  const isOwnerPrivate = scope === "owner_private";

  // 代码层硬护栏：非 owner_private 作用域强制禁用联网检索与提醒操作
  const needWebSearch = isOwnerPrivate ? Boolean(o.need_web_search) : false;
  const webQuery =
    isOwnerPrivate && needWebSearch && typeof o.web_query === "string"
      ? o.web_query.trim()
      : "";
  const reminderAction: ReminderAction = isOwnerPrivate
    ? normalizeReminderAction(o.reminder_action)
    : { type: "none" };
  const bangumiAction: BangumiAction = isOwnerPrivate
    ? normalizeBangumiAction(o.bangumi_action)
    : { type: "none" };

  return {
    need_scene_rag: Boolean(o.need_scene_rag),
    search_keywords: rawKeywords,
    semantic_query:
      typeof o.semantic_query === "string" && o.semantic_query.trim() !== ""
        ? o.semantic_query.trim()
        : defaults.semantic_query,
    topic_shifted: Boolean(o.topic_shifted),
    is_goodnight_intent: Boolean(o.is_goodnight_intent),
    nightmare_relevance: nightmareRelevance,
    direct_nightmare_inquiry: Boolean(o.direct_nightmare_inquiry),
    target_emotion:
      typeof o.target_emotion === "string" && o.target_emotion.trim() !== ""
        ? o.target_emotion.trim()
        : defaults.target_emotion,
    need_web_search: needWebSearch,
    web_query: webQuery,
    reminder_action: reminderAction,
    bangumi_action: bangumiAction,
  };
}

/**
 * DeepSeek 8 项联合路由器（支持 Mock 注入供单测，带 Schema 校验与安全默认值兜底）。
 */
export class JointRouter {
  private readonly client: RouterLlmClient;

  constructor(client: RouterLlmClient) {
    this.client = client;
  }

  public async route(input: RouterInput): Promise<{
    decision: RouterDecision;
    usedFallback: boolean;
    error?: string;
  }> {
    const recent5 = input.recentTurns.slice(-10); // 最近 5 轮（至多 10 条 user/assistant）
    const userPrompt = JSON.stringify(
      {
        scope: input.scope,
        current_beijing_time: formatBeijingFull(input.nowMs ?? Date.now()),
        sticky_slot_titles: input.stickySlotTitles,
        recent_turns: recent5,
        current_message: input.currentMessage,
      },
      null,
      2,
    );

    try {
      const rawText = await this.client.completeJson(ROUTER_SYSTEM_PROMPT, userPrompt);
      const parsed: unknown = JSON.parse(stripJsonFence(rawText));
      const decision = validateRouterDecision(parsed, input.scope, input.currentMessage);
      return { decision, usedFallback: false };
    } catch (err) {
      return {
        decision: createDefaultRouterDecision(input.currentMessage),
        usedFallback: true,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
