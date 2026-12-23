import type { StateDb } from "../db/stateDb.js";
import type {
  BangumiAction,
  BangumiCollectionStatus,
  BangumiSubjectTypeName,
  MessageScope,
} from "../types.js";
import { getBeijingParts } from "../utils/time.js";

export const BANGUMI_USER_AGENT =
  "wa2-setsuna-bot/1.0 (https://github.com/local/dsh-wa2-qq-rp)";
export const PENDING_BANGUMI_KV_KEY = "pending_bangumi_action";
const PENDING_TTL_MS = 10 * 60 * 1000;

const SUBJECT_TYPE_CODE: Record<BangumiSubjectTypeName, number> = {
  book: 1,
  anime: 2,
  music: 3,
  game: 4,
  real: 6,
};

const COLLECTION_STATUS_CODE: Record<BangumiCollectionStatus, number> = {
  wish: 1,
  collect: 2,
  doing: 3,
  on_hold: 4,
  dropped: 5,
};

const COLLECTION_STATUS_ZH: Record<BangumiCollectionStatus, string> = {
  wish: "想看",
  collect: "看过",
  doing: "在看",
  on_hold: "搁置",
  dropped: "抛弃",
};

export interface BangumiSubjectCandidate {
  id: number;
  name: string;
  name_cn: string;
  date?: string;
  eps?: number;
  score?: number;
  summary?: string;
}

interface PendingBangumiPayload {
  action: BangumiAction;
  candidates: BangumiSubjectCandidate[];
  expiresAtMs: number;
}

export interface BangumiServiceOptions {
  stateDb: StateDb;
  accessToken?: string;
  accessTokenEnv?: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export interface BangumiHandleOutcome {
  handled: boolean;
  promptHint: string | null;
}

export interface BangumiWatchingItem {
  subject_id: number;
  name: string;
  name_cn: string;
  image: string;
  cover_proxy_url: string | null;
  watched_eps: number;
  total_eps: number;
  aired_eps: number;
  unwatched_aired_sorts: number[];
  next_sort: number | null;
  status_label: string;
}

export interface BangumiWatchingResult {
  configured: boolean;
  items: BangumiWatchingItem[];
}

interface UserEpisodeItem {
  id: number;
  sort?: number;
  ep?: number;
  name?: string;
  name_cn?: string;
  airdate?: string;
  watchType: number; // 2 = 看过
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIdx < items.length) {
      const i = nextIdx;
      nextIdx += 1;
      results[i] = await worker(items[i]);
    }
  });
  await Promise.all(runners);
  return results;
}

function getBeijingDateString(nowMs: number): string {
  const p = getBeijingParts(nowMs);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

function normalizeTitle(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\s\-_:：·!！?？。.,，、~～「」『』《》()（）\[\]【】]/g, "");
}

function isExactTitleMatch(query: string, cand: BangumiSubjectCandidate): boolean {
  const q = normalizeTitle(query);
  if (!q) return false;
  return normalizeTitle(cand.name_cn || "") === q || normalizeTitle(cand.name || "") === q;
}

function isOrderedSubsequence(needle: string, haystack: string): boolean {
  if (!needle || !haystack || needle.length > haystack.length) return false;
  let ni = 0;
  for (let hi = 0; hi < haystack.length && ni < needle.length; hi += 1) {
    if (haystack[hi] === needle[ni]) ni += 1;
  }
  return ni === needle.length;
}

function displayTitle(cand: BangumiSubjectCandidate): string {
  return (cand.name_cn && cand.name_cn.trim()) || cand.name || `#${cand.id}`;
}

export function parseChoiceFromText(text: string): number | undefined {
  const t = text.trim();
  if (/^[123]$/.test(t)) return Number(t);
  const m = t.match(
    /(?:^|[^\d])(?:第|选|选第|就|就选|是第?|肯定是第?)([123一二三])[个部项条]?(?:吧|呀|啊|呢|呗|了|。|！|!|$)/,
  );
  if (!m) return undefined;
  const map: Record<string, number> = { "1": 1, "2": 2, "3": 3, 一: 1, 二: 2, 三: 3 };
  return map[m[1]];
}

function isReferringToWatchingList(text: string): boolean {
  return /在看列表|在看里|在看那个|在看那部|追番列表|正在看的那/.test(text);
}

/**
 * Owner 私聊专属 Bangumi 官方 REST API v0 追番管理服务：
 * - 零额外进程、零额外内存，100% 仅限 owner_private；
 * - 严格携带规范 User-Agent 与 Bearer Token，10s 超时；
 * - 支持自动缓存 /v0/me 用户名、在看优先匹配、模糊番名防误标反问确认（kv_state TTL 10 分钟）与 6 项核心能力。
 */
export class BangumiService {
  private readonly stateDb: StateDb;
  private readonly accessToken: string;
  private readonly accessTokenEnv: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private cachedUsername: string | null = null;

  constructor(options: BangumiServiceOptions) {
    this.stateDb = options.stateDb;
    this.accessToken = (options.accessToken ?? "").trim();
    this.accessTokenEnv = options.accessTokenEnv ?? "BANGUMI_ACCESS_TOKEN";
    this.baseUrl = (options.baseUrl ?? "https://api.bgm.tv/v0").replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? (() => Date.now());
  }

  private resolveToken(): string {
    const fromEnv = this.accessTokenEnv ? (process.env[this.accessTokenEnv] ?? "").trim() : "";
    return fromEnv || this.accessToken;
  }

  public isTokenConfigured(): boolean {
    return this.resolveToken().length > 0;
  }

  /**
   * 供 App / Web 控制台调用的结构化「在看」列表接口：
   * 复用并发分集拉取与 Math.max(mainEps.length, subject.eps ?? 0) 逻辑，
   * 精确计算已看/总话数、已播话数、已更新未看话数列表、下一待看话数与状态标签。
   */
  public async getWatchingStructured(nowMs = this.now()): Promise<BangumiWatchingResult> {
    if (!this.isTokenConfigured()) {
      return { configured: false, items: [] };
    }

    const username = await this.getUsername();
    if (!username) {
      throw new Error("Bangumi /v0/me failed");
    }

    const res = await this.requestJson<{
      data?: Array<{
        subject_id: number;
        ep_status?: number;
        subject?: {
          name?: string;
          name_cn?: string;
          eps?: number;
          image?: string;
          images?: {
            common?: string;
            medium?: string;
            large?: string;
            small?: string;
            grid?: string;
          };
        };
      }>;
    }>("GET", `/users/${encodeURIComponent(username)}/collections?subject_type=2&type=3&limit=20`);

    if (!res.ok || !Array.isArray(res.data?.data)) {
      throw new Error(`Bangumi collections HTTP ${res.status}`);
    }

    const rawItems = res.data.data;
    if (rawItems.length === 0) {
      return { configured: true, items: [] };
    }

    const todayStr = getBeijingDateString(nowMs);

    const structured = await mapWithConcurrency(rawItems, 4, async (it): Promise<BangumiWatchingItem> => {
      const name = it.subject?.name ?? "";
      const nameCn = it.subject?.name_cn ?? "";
      const image =
        it.subject?.images?.common ||
        it.subject?.images?.medium ||
        it.subject?.images?.large ||
        it.subject?.images?.small ||
        it.subject?.image ||
        "";
      const coverProxyUrl = /^https:\/\/lain\.bgm\.tv\//i.test(image)
        ? `/api/v1/bangumi/cover?url=${encodeURIComponent(image)}`
        : null;

      const fallbackWatched = it.ep_status ?? 0;
      const fallbackTotal = it.subject?.eps ?? 0;

      try {
        const mainEps = await this.fetchUserCollectionEpisodes(it.subject_id);
        if (!mainEps || mainEps.length === 0) {
          return {
            subject_id: it.subject_id,
            name,
            name_cn: nameCn,
            image,
            cover_proxy_url: coverProxyUrl,
            watched_eps: fallbackWatched,
            total_eps: fallbackTotal,
            aired_eps: 0,
            unwatched_aired_sorts: [],
            next_sort: fallbackTotal > fallbackWatched ? fallbackWatched + 1 : null,
            status_label: "分集信息暂缺",
          };
        }

        const watchedEps = mainEps.filter((e) => e.watchType === 2).length;
        const totalEps = Math.max(mainEps.length, it.subject?.eps ?? 0);
        const hasAnyAirdate = mainEps.some(
          (e) => typeof e.airdate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(e.airdate),
        );
        const airedEps = mainEps.filter(
          (e) =>
            typeof e.airdate === "string" &&
            /^\d{4}-\d{2}-\d{2}$/.test(e.airdate) &&
            e.airdate <= todayStr,
        );
        const unwatchedAired = airedEps.filter((e) => e.watchType !== 2);
        const unwatchedAiredSorts = unwatchedAired.map((e, idx) => e.sort ?? e.ep ?? idx + 1);
        const nextUnwatched = mainEps.find((e) => e.watchType !== 2);
        const nextSort = nextUnwatched ? (nextUnwatched.sort ?? nextUnwatched.ep ?? null) : null;

        let statusLabel = "";
        if (!hasAnyAirdate) {
          statusLabel = "放送日未知";
        } else if (airedEps.length === 0) {
          statusLabel = "尚未开播";
        } else if (unwatchedAired.length === 0) {
          const latestNum =
            airedEps[airedEps.length - 1].sort ??
            airedEps[airedEps.length - 1].ep ??
            airedEps.length;
          statusLabel = `已追平最新(播至第${latestNum}话)`;
        } else {
          const preview = unwatchedAired
            .slice(0, 3)
            .map((e) => `第${e.sort ?? e.ep}话`)
            .join("、");
          const suffix = unwatchedAired.length > 3 ? `等共${unwatchedAired.length}集` : "";
          statusLabel = `已更新未看：${preview}${suffix}`;
        }

        return {
          subject_id: it.subject_id,
          name,
          name_cn: nameCn,
          image,
          cover_proxy_url: coverProxyUrl,
          watched_eps: watchedEps,
          total_eps: totalEps,
          aired_eps: airedEps.length,
          unwatched_aired_sorts: unwatchedAiredSorts,
          next_sort: nextSort,
          status_label: statusLabel,
        };
      } catch {
        return {
          subject_id: it.subject_id,
          name,
          name_cn: nameCn,
          image,
          cover_proxy_url: coverProxyUrl,
          watched_eps: fallbackWatched,
          total_eps: fallbackTotal,
          aired_eps: 0,
          unwatched_aired_sorts: [],
          next_sort: fallbackTotal > fallbackWatched ? fallbackWatched + 1 : null,
          status_label: "分集信息暂缺",
        };
      }
    });

    return { configured: true, items: structured };
  }

  public async handleAction(
    scope: MessageScope,
    action: BangumiAction,
    userMessage = "",
    nowMs = this.now(),
  ): Promise<BangumiHandleOutcome> {
    // 双重作用域硬锁死：非 owner_private 绝对不执行任何 Bangumi 操作
    if (scope !== "owner_private") {
      return { handled: false, promptHint: null };
    }

    // 1. 检查是否有未过期的待确认候选（kv_state pending_bangumi_action）
    const pending = this.loadPending(nowMs);
    const choice =
      action.confirm_choice ?? (action.type === "none" ? parseChoiceFromText(userMessage) : undefined);
    if (pending && choice !== undefined && choice >= 1 && choice <= pending.candidates.length) {
      const token = this.resolveToken();
      if (!token) {
        return {
          handled: true,
          promptHint:
            "尚未配置 Bangumi 令牌（BANGUMI_ACCESS_TOKEN），告知对方在 VPS 的 /opt/wa2-bot/env/wa2-bot.env 配好即可。",
        };
      }
      const chosen = pending.candidates[choice - 1];
      this.clearPending();
      return this.executeWriteOnSubject(pending.action, chosen, false);
    }

    // 1.5 自然确认表达：例如“当然是我的在看列表里面的啊” -> 若候选中恰好 1 条在用户的在看列表里则直接选中
    if (pending && isReferringToWatchingList(userMessage)) {
      const token = this.resolveToken();
      if (token) {
        const typeCode = SUBJECT_TYPE_CODE[pending.action.subject_type ?? "anime"];
        const watching = await this.fetchWatchingList(typeCode);
        const watchingIds = new Set(watching.map((w) => w.id));
        const inWatching = pending.candidates.filter((c) => watchingIds.has(c.id));
        if (inWatching.length === 1) {
          this.clearPending();
          return this.executeWriteOnSubject(pending.action, inWatching[0], true);
        }
      }
    }

    if (action.type === "none") {
      return { handled: false, promptHint: null };
    }

    // 2. 令牌检查与优雅降级
    const token = this.resolveToken();
    if (!token) {
      return {
        handled: true,
        promptHint:
          "当前尚未配置 Bangumi 个人令牌（BANGUMI_ACCESS_TOKEN），暂时无法读写追番记录。简短提醒对方在 VPS 的 /opt/wa2-bot/env/wa2-bot.env 中配置令牌并重启服务即可。",
      };
    }

    try {
      switch (action.type) {
        case "mark_episode":
          return await this.handleMarkEpisode(action, nowMs);
        case "update_collection":
          return await this.handleUpdateCollection(action, nowMs);
        case "list_watching":
        case "get_progress":
          return await this.handleListOrProgress(action, nowMs);
        case "search_subject":
          return await this.handleSearchSubject(action);
        default:
          return { handled: false, promptHint: null };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        handled: true,
        promptHint: `调用 Bangumi 接口出现临时异常（${msg}），简短告知对方稍后再试即可。`,
      };
    }
  }

  private async handleMarkEpisode(
    action: BangumiAction,
    nowMs: number,
  ): Promise<BangumiHandleOutcome> {
    if (!action.title) {
      return {
        handled: true,
        promptHint: "对方想标记观看集数但没说清楚片名，顺口问一下是哪一部即可。",
      };
    }

    const typeCode = SUBJECT_TYPE_CODE[action.subject_type ?? "anime"];
    const watchingList = await this.fetchWatchingList(typeCode);
    // 优先在用户当前「在看」列表里匹配（精确 -> 子串 -> 有序子序列），减少误搜
    const watchingHit = this.matchInWatchingCandidates(action.title, watchingList);
    if (watchingHit) {
      return this.executeWriteOnSubject(action, watchingHit, true);
    }

    const watchingIds = new Set(watchingList.map((w) => w.id));
    const resolved = await this.searchAndDisambiguate(action, typeCode, nowMs, watchingIds);
    if (resolved.kind !== "matched") {
      return { handled: true, promptHint: resolved.promptHint };
    }
    return this.executeWriteOnSubject(action, resolved.subject, resolved.alreadyInCollection);
  }

  private async handleUpdateCollection(
    action: BangumiAction,
    nowMs: number,
  ): Promise<BangumiHandleOutcome> {
    if (!action.title) {
      return {
        handled: true,
        promptHint: "对方想更新 Bangumi 收藏或评分但没提到片名，顺口问一下是哪一部即可。",
      };
    }
    const typeCode = SUBJECT_TYPE_CODE[action.subject_type ?? "anime"];
    const resolved = await this.searchAndDisambiguate(action, typeCode, nowMs);
    if (resolved.kind !== "matched") {
      return { handled: true, promptHint: resolved.promptHint };
    }
    return this.executeWriteOnSubject(action, resolved.subject, resolved.alreadyInCollection);
  }

  private async executeWriteOnSubject(
    action: BangumiAction,
    subject: BangumiSubjectCandidate,
    alreadyInCollection: boolean,
  ): Promise<BangumiHandleOutcome> {
    const titleStr = displayTitle(subject);

    if (action.type === "mark_episode") {
      // 若尚未收藏则先设为在看 (type: 3)
      if (!alreadyInCollection) {
        const colRes = await this.requestJson("POST", `/users/-/collections/${subject.id}`, {
          type: COLLECTION_STATUS_CODE.doing,
        });
        if (!colRes.ok) {
          return {
            handled: true,
            promptHint: `将《${titleStr}》加入 Bangumi 在看列表失败（HTTP ${colRes.status}），简短告知对方稍后再试。`,
          };
        }
      }

      const eps = await this.fetchSubjectEpisodesWithFallback(subject.id);
      if (!eps) {
        return {
          handled: true,
          promptHint: `获取《${titleStr}》的分集列表失败，简短告知对方稍后再试。`,
        };
      }
      if (eps.length === 0) {
        return {
          handled: true,
          promptHint: `《${titleStr}》暂无正篇分集数据，如实告知对方即可。`,
        };
      }

      // 1) 未指定集数（如“点一下 / 帮我标一下 / 刚看完这集”）-> 自动标记第一集未看正篇
      if (action.episode_start === undefined) {
        const nextEp = eps.find((e) => e.watchType !== 2);
        if (!nextEp) {
          return {
            handled: true,
            promptHint: `《${titleStr}》的正篇分集已经全部标成看过了，简短告诉对方即可。`,
          };
        }
        const putRes = await this.requestJson(
          "PUT",
          `/users/-/collections/-/episodes/${nextEp.id}`,
          { type: 2 },
        );
        if (!putRes.ok) {
          return {
            handled: true,
            promptHint: `标记《${titleStr}》第 ${nextEp.sort ?? nextEp.ep ?? 1} 话看过失败（HTTP ${putRes.status}），简短告知对方稍后再试。`,
          };
        }
        const epNum = nextEp.sort ?? nextEp.ep ?? 1;
        return {
          handled: true,
          promptHint: `已将《${titleStr}》下一集未看正篇（第 ${epNum} 话）标为看过${!alreadyInCollection ? "（并设为在看）" : ""}。用日常口吻简短说一声即可，不必刻意追问。`,
        };
      }

      // 2) 指定了集数 start..end：第 1 顺位按真实话数 sort，第 2 顺位按季内序号 ep，第 3 顺位按 1-based 位置兜底
      const start = action.episode_start;
      const end =
        action.episode_end !== undefined && action.episode_end >= start
          ? action.episode_end
          : start;

      let matchedBySeasonFallback = false;
      let matchedEps = eps.filter(
        (e) => typeof e.sort === "number" && e.sort >= start && e.sort <= end,
      );
      if (matchedEps.length === 0) {
        matchedEps = eps.filter(
          (e) => typeof e.ep === "number" && e.ep >= start && e.ep <= end,
        );
        if (matchedEps.length > 0) matchedBySeasonFallback = true;
      }
      if (matchedEps.length === 0) {
        matchedEps = eps.filter((_e, idx) => idx + 1 >= start && idx + 1 <= end);
        if (matchedEps.length > 0) matchedBySeasonFallback = true;
      }

      if (matchedEps.length === 0) {
        const firstNum = eps[0].sort ?? eps[0].ep ?? 1;
        const lastNum =
          eps[eps.length - 1].sort ??
          eps[eps.length - 1].ep ??
          Math.max(eps.length, subject.eps ?? 0);
        return {
          handled: true,
          promptHint: `《${titleStr}》里没有找到第 ${start === end ? start : `${start}-${end}`} 集（该条目正篇编号为第 ${firstNum}–${lastNum} 话），如实告知对方核对集数。`,
        };
      }

      if (matchedEps.length === 1) {
        const targetEp = matchedEps[0];
        const putRes = await this.requestJson(
          "PUT",
          `/users/-/collections/-/episodes/${targetEp.id}`,
          { type: 2 },
        );
        if (!putRes.ok) {
          return {
            handled: true,
            promptHint: `标记《${titleStr}》第 ${targetEp.sort ?? start} 集看过失败（HTTP ${putRes.status}），简短告知对方稍后再试。`,
          };
        }
        const realNum = targetEp.sort ?? targetEp.ep ?? start;
        const epLabel =
          matchedBySeasonFallback && realNum !== start
            ? `第 ${realNum} 话（本季第 ${start} 集）`
            : `第 ${realNum} 集`;
        return {
          handled: true,
          promptHint: `已将《${titleStr}》${epLabel}标为看过${!alreadyInCollection ? "（并设为在看）" : ""}。用日常口吻简短说一声即可，不必刻意追问。`,
        };
      }

      const patchRes = await this.requestJson(
        "PATCH",
        `/users/-/collections/${subject.id}/episodes`,
        {
          episode_id: matchedEps.map((e) => e.id),
          type: 2,
        },
      );
      if (!patchRes.ok) {
        return {
          handled: true,
          promptHint: `批量标记《${titleStr}》第 ${start}-${end} 集看过失败（HTTP ${patchRes.status}），简短告知对方稍后再试。`,
        };
      }
      const rStart = matchedEps[0].sort ?? start;
      const rEnd = matchedEps[matchedEps.length - 1].sort ?? end;
      const rangeLabel =
        matchedBySeasonFallback && (rStart !== start || rEnd !== end)
          ? `第 ${rStart}–${rEnd} 话（本季第 ${start}–${end} 集）`
          : `第 ${rStart}–${rEnd} 集`;
      return {
        handled: true,
        promptHint: `已批量将《${titleStr}》${rangeLabel}（共 ${matchedEps.length} 集）标为看过${!alreadyInCollection ? "（并设为在看）" : ""}。用日常口吻简短说一声即可，不必刻意追问。`,
      };
    }

    // update_collection
    const statusKey: BangumiCollectionStatus = action.collection_status ?? "doing";
    const body: Record<string, unknown> = {
      type: COLLECTION_STATUS_CODE[statusKey],
    };
    if (action.rate !== undefined) body.rate = action.rate;
    if (action.comment !== undefined) body.comment = action.comment;

    const colRes = await this.requestJson("POST", `/users/-/collections/${subject.id}`, body);
    if (!colRes.ok) {
      return {
        handled: true,
        promptHint: `更新《${titleStr}》的 Bangumi 收藏状态失败（HTTP ${colRes.status}），简短告知对方稍后再试。`,
      };
    }

    const extras: string[] = [];
    if (action.rate !== undefined) extras.push(`评分 ${action.rate}/10`);
    if (action.comment) extras.push(`短评「${action.comment}」`);
    const extraTxt = extras.length > 0 ? `，并记录了${extras.join("、")}` : "";
    return {
      handled: true,
      promptHint: `已将《${titleStr}》设为「${COLLECTION_STATUS_ZH[statusKey]}」${extraTxt}。用日常口吻简短说一声即可，不必刻意追问。`,
    };
  }

  private async handleListOrProgress(
    action: BangumiAction,
    nowMs: number,
  ): Promise<BangumiHandleOutcome> {
    const username = await this.getUsername();
    if (!username) {
      return {
        handled: true,
        promptHint: "获取 Bangumi 当前用户信息（/v0/me）失败，可能是令牌无效或过期，请温柔提醒对方检查令牌。",
      };
    }
    const typeCode = SUBJECT_TYPE_CODE[action.subject_type ?? "anime"];
    const res = await this.requestJson<{
      data?: Array<{
        subject_id: number;
        ep_status?: number;
        subject?: { name?: string; name_cn?: string; eps?: number };
      }>;
    }>("GET", `/users/${encodeURIComponent(username)}/collections?subject_type=${typeCode}&type=3&limit=20`);

    if (!res.ok || !res.data?.data) {
      return {
        handled: true,
        promptHint: `查询 Bangumi 在看列表失败（HTTP ${res.status}），请温和告知对方稍后再试。`,
      };
    }

    const items = res.data.data;
    if (items.length === 0) {
      return {
        handled: true,
        promptHint: "查询 Bangumi 结果：当前「在看」列表是空的，还没有正在追的条目。",
      };
    }

    const todayStr = getBeijingDateString(nowMs);

    const summarizeItem = async (it: {
      subject_id: number;
      ep_status?: number;
      subject?: { name?: string; name_cn?: string; eps?: number };
    }): Promise<string> => {
      const name = it.subject?.name_cn || it.subject?.name || `#${it.subject_id}`;
      const fallbackTotal = it.subject?.eps ? `${it.subject.eps}` : "?";
      const fallbackLine = `《${name}》(${it.ep_status ?? 0}/${fallbackTotal})`;

      try {
        const eps = await this.fetchUserCollectionEpisodes(it.subject_id);
        if (!eps || eps.length === 0) return fallbackLine;

        const watchedCount = eps.filter((e) => e.watchType === 2).length;
        const totalCount = Math.max(eps.length, it.subject?.eps ?? 0);
        const hasAnyAirdate = eps.some(
          (e) => typeof e.airdate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(e.airdate),
        );
        const airedEps = eps.filter(
          (e) =>
            typeof e.airdate === "string" &&
            /^\d{4}-\d{2}-\d{2}$/.test(e.airdate) &&
            e.airdate <= todayStr,
        );
        const unwatchedAired = airedEps.filter((e) => e.watchType !== 2);

        let statusTag = "";
        if (!hasAnyAirdate) {
          statusTag = "放送日未知";
        } else if (airedEps.length === 0) {
          statusTag = "尚未开播";
        } else if (unwatchedAired.length === 0) {
          const latestNum =
            airedEps[airedEps.length - 1].sort ??
            airedEps[airedEps.length - 1].ep ??
            airedEps.length;
          statusTag = `已追平最新(播至第${latestNum}话)`;
        } else {
          const preview = unwatchedAired
            .slice(0, 3)
            .map((e) => `第${e.sort ?? e.ep}话(${e.airdate!.slice(5)})`)
            .join("、");
          const suffix =
            unwatchedAired.length > 3 ? `等共${unwatchedAired.length}集` : "";
          statusTag = `已更新未看：${preview}${suffix}`;
        }

        const extraNotes: string[] = [];
        const firstSort = eps[0].sort;
        const lastSort = eps[eps.length - 1].sort;
        if (typeof firstSort === "number" && firstSort > 1 && typeof lastSort === "number") {
          extraNotes.push(`话数编号: ${firstSort}–${lastSort}`);
          const nextUnwatched = eps.find((e) => e.watchType !== 2);
          if (nextUnwatched) {
            extraNotes.push(`下一集待看: 第${nextUnwatched.sort ?? nextUnwatched.ep}话`);
          }
        }

        const details = [statusTag, ...extraNotes].filter(Boolean).join("；");
        return `《${name}》已看 ${watchedCount}/${totalCount} 集（${details}）`;
      } catch {
        return fallbackLine;
      }
    };

    if (action.type === "get_progress" && action.title) {
      const q = normalizeTitle(action.title);
      const matched = items.filter((it) => {
        const cn = normalizeTitle(it.subject?.name_cn ?? "");
        const orig = normalizeTitle(it.subject?.name ?? "");
        return (cn && (cn.includes(q) || q.includes(cn))) || (orig && (orig.includes(q) || q.includes(orig)));
      });
      if (matched.length > 0) {
        const lines = await mapWithConcurrency(matched, 4, summarizeItem);
        return {
          handled: true,
          promptHint: `Bangumi 追番进度查询结果（截至北京时间 ${todayStr}）：\n${lines.join("\n")}\n请用自然口语告诉对方。`,
        };
      }
    }

    const targets = items.slice(0, 12);
    const lines = await mapWithConcurrency(targets, 4, summarizeItem);
    return {
      handled: true,
      promptHint: `Bangumi 当前在看清单（共 ${items.length} 部，截至北京时间 ${todayStr}）：\n${lines.join("\n")}\n请用自然口语转述给对方（重点提醒已更新未看的集数，不要用 Markdown 列表）。`,
    };
  }

  private async fetchUserCollectionEpisodes(subjectId: number): Promise<UserEpisodeItem[] | null> {
    const res = await this.requestJson<{
      data?: Array<{
        episode?: {
          id?: number;
          sort?: number;
          ep?: number;
          name?: string;
          name_cn?: string;
          airdate?: string;
        };
        type?: number;
      }>;
    }>("GET", `/users/-/collections/${subjectId}/episodes?episode_type=0&limit=100`);

    if (!res.ok || !Array.isArray(res.data?.data)) return null;
    const mapped: UserEpisodeItem[] = [];
    for (const row of res.data.data) {
      const ep = row.episode;
      if (!ep || typeof ep.id !== "number") continue;
      mapped.push({
        id: ep.id,
        sort: typeof ep.sort === "number" ? ep.sort : undefined,
        ep: typeof ep.ep === "number" ? ep.ep : undefined,
        name: ep.name,
        name_cn: ep.name_cn,
        airdate: ep.airdate,
        watchType: typeof row.type === "number" ? row.type : 0,
      });
    }
    mapped.sort((a, b) => (a.sort ?? a.ep ?? a.id) - (b.sort ?? b.ep ?? b.id));
    return mapped;
  }

  private async fetchSubjectEpisodesWithFallback(subjectId: number): Promise<UserEpisodeItem[] | null> {
    const userEps = await this.fetchUserCollectionEpisodes(subjectId);
    if (userEps && userEps.length > 0) return userEps;

    const epRes = await this.requestJson<{
      data?: Array<{
        id: number;
        sort?: number;
        ep?: number;
        name?: string;
        name_cn?: string;
        airdate?: string;
      }>;
    }>("GET", `/episodes?subject_id=${subjectId}&type=0&limit=100`);

    if (!epRes.ok || !Array.isArray(epRes.data?.data)) return null;
    const mapped: UserEpisodeItem[] = epRes.data.data.map((e) => ({
      id: e.id,
      sort: typeof e.sort === "number" ? e.sort : undefined,
      ep: typeof e.ep === "number" ? e.ep : undefined,
      name: e.name,
      name_cn: e.name_cn,
      airdate: e.airdate,
      watchType: 0,
    }));
    mapped.sort((a, b) => (a.sort ?? a.ep ?? a.id) - (b.sort ?? b.ep ?? b.id));
    return mapped;
  }

  private async handleSearchSubject(action: BangumiAction): Promise<BangumiHandleOutcome> {
    if (!action.title) {
      return {
        handled: true,
        promptHint: "对方想查作品信息但没有说清片名，请自然询问想查哪一部。",
      };
    }
    const typeCode = SUBJECT_TYPE_CODE[action.subject_type ?? "anime"];
    const cands = await this.searchSubjects(action.title, typeCode);
    if (cands.length === 0) {
      return {
        handled: true,
        promptHint: `在 Bangumi 没有搜到与「${action.title}」相关的作品，请温柔告知对方可以换个关键词试试。`,
      };
    }
    const lines = cands.slice(0, 3).map((c, idx) => {
      const name = displayTitle(c);
      const score = c.score ? `评分 ${c.score}` : "暂无评分";
      const eps = c.eps ? `共 ${c.eps} 话` : "话数未知";
      const date = c.date ? `放送 ${c.date}` : "";
      const brief = c.summary ? `简介：${c.summary.replace(/\s+/g, " ").slice(0, 80)}` : "";
      return `${idx + 1}. 《${name}》（${[score, eps, date].filter(Boolean).join("，")}）${brief ? ` ${brief}` : ""}`;
    });
    return {
      handled: true,
      promptHint: `Bangumi 作品检索结果：\n${lines.join("\n")}\n请用雪菜自然的口语分享给对方，不要使用 Markdown 格式。`,
    };
  }

  private async fetchWatchingList(typeCode: number): Promise<BangumiSubjectCandidate[]> {
    const username = await this.getUsername();
    if (!username) return [];
    const res = await this.requestJson<{
      data?: Array<{
        subject_id: number;
        subject?: { name?: string; name_cn?: string; date?: string; eps?: number };
      }>;
    }>("GET", `/users/${encodeURIComponent(username)}/collections?subject_type=${typeCode}&type=3&limit=20`);

    if (!res.ok || !res.data?.data) return [];
    return res.data.data.map((it) => ({
      id: it.subject_id,
      name: it.subject?.name ?? "",
      name_cn: it.subject?.name_cn ?? "",
      date: it.subject?.date,
      eps: it.subject?.eps,
    }));
  }

  public matchInWatchingCandidates(
    title: string,
    cands: BangumiSubjectCandidate[],
  ): BangumiSubjectCandidate | null {
    // 第 1 顺位：精确匹配
    const exacts = cands.filter((c) => isExactTitleMatch(title, c));
    if (exacts.length === 1) return exacts[0];

    const q = normalizeTitle(title);
    if (q.length >= 2) {
      // 第 2 顺位：连续子串包含
      const partials = cands.filter((c) => {
        const cn = normalizeTitle(c.name_cn);
        const orig = normalizeTitle(c.name);
        return (cn && (cn.includes(q) || q.includes(cn))) || (orig && (orig.includes(q) || q.includes(orig)));
      });
      if (partials.length === 1) return partials[0];

      // 第 3 顺位：有序子序列匹配（如“暗少”唯一命中“某暗部的少女共栖”）
      const subseqs = cands.filter((c) => {
        const cn = normalizeTitle(c.name_cn);
        const orig = normalizeTitle(c.name);
        return isOrderedSubsequence(q, cn) || isOrderedSubsequence(q, orig);
      });
      if (subseqs.length === 1) return subseqs[0];
    }
    return null;
  }

  private async searchAndDisambiguate(
    action: BangumiAction,
    typeCode: number,
    nowMs: number,
    preloadedWatchingIds?: Set<number>,
  ): Promise<
    | { kind: "matched"; subject: BangumiSubjectCandidate; alreadyInCollection: boolean }
    | { kind: "ambiguous" | "not_found"; promptHint: string }
  > {
    const title = action.title ?? "";
    const cands = await this.searchSubjects(title, typeCode);
    if (cands.length === 0) {
      return {
        kind: "not_found",
        promptHint: `在 Bangumi 没搜到与「${title}」匹配的条目，尚未修改。让对方换个译名或原名试试即可。`,
      };
    }

    if (cands.length === 1) {
      return {
        kind: "matched",
        subject: cands[0],
        alreadyInCollection: Boolean(preloadedWatchingIds?.has(cands[0].id)),
      };
    }

    // 交叉比对「在看」列表：若 mark_episode / get_progress 搜出多条候选但恰好只有 1 条在用户的在看列表里，直接自动命中
    if (action.type === "mark_episode" || action.type === "get_progress") {
      const watchingIds =
        preloadedWatchingIds ??
        new Set((await this.fetchWatchingList(typeCode)).map((w) => w.id));
      const inWatching = cands.filter((c) => watchingIds.has(c.id));
      if (inWatching.length === 1) {
        return { kind: "matched", subject: inWatching[0], alreadyInCollection: true };
      }
    }

    // 多候选时仅当首条唯一精确命中才直接执行，否则存入 kv_state 分行列出候选确认
    const exactMatches = cands.filter((c) => isExactTitleMatch(title, c));
    if (exactMatches.length === 1 && exactMatches[0].id === cands[0].id) {
      return {
        kind: "matched",
        subject: cands[0],
        alreadyInCollection: Boolean(preloadedWatchingIds?.has(cands[0].id)),
      };
    }

    const top3 = cands.slice(0, 3);
    const pending: PendingBangumiPayload = {
      action,
      candidates: top3,
      expiresAtMs: nowMs + PENDING_TTL_MS,
    };
    this.stateDb.setKv(PENDING_BANGUMI_KV_KEY, JSON.stringify(pending));

    const optLines = top3.map((c, idx) => {
      const cn = c.name_cn ? `${c.name_cn}` : c.name;
      const orig = c.name_cn && c.name && c.name !== c.name_cn ? ` / ${c.name}` : "";
      const meta = [c.date ? `${c.date}` : "", c.eps ? `${c.eps}话` : ""].filter(Boolean).join("，");
      return `${idx + 1}. 《${cn}${orig}》${meta ? `（${meta}）` : ""}`;
    });

    return {
      kind: "ambiguous",
      promptHint:
        `搜到多个相近条目，尚未修改 Bangumi。请用自然口语分行列出以下候选让对方确认是哪一部（每条独占一行，不要提及任何系统规则或防误标术语）：\n` +
        optLines.join("\n"),
    };
  }

  private async searchSubjects(
    keyword: string,
    typeCode: number,
  ): Promise<BangumiSubjectCandidate[]> {
    const res = await this.requestJson<{
      data?: Array<{
        id: number;
        name?: string;
        name_cn?: string;
        date?: string;
        eps?: number;
        rating?: { score?: number };
        score?: number;
        summary?: string;
      }>;
    }>("POST", "/search/subjects", {
      keyword,
      filter: { type: [typeCode] },
    });

    if (!res.ok || !res.data?.data) return [];
    return res.data.data.map((it) => ({
      id: it.id,
      name: it.name ?? "",
      name_cn: it.name_cn ?? "",
      date: it.date,
      eps: it.eps,
      score: it.rating?.score ?? it.score,
      summary: it.summary,
    }));
  }

  private async getUsername(): Promise<string | null> {
    if (this.cachedUsername) return this.cachedUsername;
    const res = await this.requestJson<{ username?: string; id?: number }>("GET", "/me");
    if (res.ok && res.data?.username) {
      this.cachedUsername = res.data.username;
      return this.cachedUsername;
    }
    return null;
  }

  private loadPending(nowMs: number): PendingBangumiPayload | null {
    const raw = this.stateDb.getKv(PENDING_BANGUMI_KV_KEY);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as PendingBangumiPayload;
      if (!parsed || !Array.isArray(parsed.candidates) || typeof parsed.expiresAtMs !== "number") {
        this.clearPending();
        return null;
      }
      if (nowMs > parsed.expiresAtMs) {
        this.clearPending();
        return null;
      }
      return parsed;
    } catch {
      this.clearPending();
      return null;
    }
  }

  private clearPending(): void {
    this.stateDb.setKv(PENDING_BANGUMI_KV_KEY, "");
  }

  private async requestJson<T = unknown>(
    method: string,
    apiPath: string,
    body?: unknown,
  ): Promise<{ ok: boolean; status: number; data: T | null }> {
    const token = this.resolveToken();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const headers: Record<string, string> = {
        "User-Agent": BANGUMI_USER_AGENT,
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      };
      if (body !== undefined) {
        headers["Content-Type"] = "application/json";
      }
      const res = await this.fetchImpl(`${this.baseUrl}${apiPath}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      if (!res.ok) {
        return { ok: false, status: res.status, data: null };
      }
      if (res.status === 204 || res.status === 202) {
        return { ok: true, status: res.status, data: null };
      }
      const text = await res.text();
      if (!text.trim()) {
        return { ok: true, status: res.status, data: null };
      }
      return { ok: true, status: res.status, data: JSON.parse(text) as T };
    } finally {
      clearTimeout(timer);
    }
  }
}
