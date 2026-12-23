import fs from "node:fs";
import path from "node:path";
import type { DiaryRow, StateDb } from "../db/stateDb.js";
import type { AgyClient } from "../llm/agyClient.js";
import { runPostCheck, type NameRewriteClient } from "../output/postCheck.js";
import { getBeijingParts, getLogicDate } from "../utils/time.js";

export type DiaryTriggerSource = "goodnight" | "scheduled_0400" | "manual";

export const DIARY_V1_PROMPT_TEMPLATE = `请根据下面 {{logicDate}} 当天的聊天记录，帮用户整理一份「我」的第一人称日常日记草稿（供直接粘贴进 Diarium 日记本）。
【严格写作要求】
1. 以“我”的第一人称口语撰写，一件事一短段（每段 1–2 句自然大白话，如起床、上课、折腾技术、看番、发过的照片与链接、吐槽、突发新想法、下一步计划等）。
2. 严格忠实于当日聊天记录里用户真实做过或说过的事情，绝对禁止编造未提及的事实、禁止写鸡汤/抒情/文艺腔、禁止塞入纯寒暄套话。
3. 篇幅随当天事情多少自然落在约 100–350 字（事少就简短三四段，事多自然展开）。不要输出任何标题（如 # 日期）或开场白，直接输出正文分段。

【今日对话记录】
{{transcript}}`;

export const DIARY_SETSUNA_NOTE_PROMPT_TEMPLATE = `你是小木曾雪菜。现在是 {{logicDate}} 的两阶段日记收尾时刻。
下面给你两份文本：
1. 【修改前初稿 V1】：你原本根据今天白天聊天知道的内容；
2. 【用户定稿正文 V2】：对方亲自修改、润色或补充后的最终日记。

请你仔细对比 V1 与 V2，留意对方修改或补充了哪些白天没和你说过的新事情、小细节或真实心情，然后以雪菜的真实口吻写一段 120–260 字的「雪菜小记」。
【风格与红线】
1. 去讨好、自然克制、细腻真诚，像熟悉彼此的恋人睡前留下的随笔批注，不要夸张彩虹屁，不要刻意煽情或鸡汤。
2. 严禁使用任何 Markdown 粗体（**）、列表符号（- / * / 1.）、标题（### 雪菜小记）或分隔线（---），直接输出纯文本段落。
3. 绝对禁止直呼“春希/春希君/春希くん/北原”。

【修改前初稿 V1】
{{draftV1}}

【用户定稿正文 V2】
{{finalUserText}}`;

export interface DiaryGenerateResult {
  action: "created" | "appended" | "skipped";
  logicDate: string;
  reason?: string;
  filePath?: string;
  diary?: DiaryRow;
}

export interface GenerateSetsunaNoteSuccess {
  ok: true;
  filePath: string;
  addedMemoryCardId?: number;
  diary: {
    logic_date: string;
    stage: "finalized";
    draft_v1_md: string;
    pure_user_text: string;
    setsuna_note: string;
    content_md: string;
    updated_at: string;
  };
}

export interface GenerateSetsunaNoteFailure {
  ok: false;
  status: 400 | 404;
  error: string;
}

export type GenerateSetsunaNoteResult = GenerateSetsunaNoteSuccess | GenerateSetsunaNoteFailure;

export interface DiaryServiceOptions {
  stateDb: StateDb;
  agyClient: AgyClient;
  diaryDir: string;
  diaryModel?: string;
  autoGoodnightEnabled?: boolean;
  fallbackHourCst?: number;
  minTurns?: number;          // 默认 3 轮
  appendMinTurns?: number;    // 晚安后补聊默认 >= 4 轮追加【深夜补记】
  includeSetsunaNote?: boolean; // 默认 true：在我的日记草稿末尾附一段雪菜小记
  rewriteClient?: NameRewriteClient;
  onDiaryCompleted?: (logicDate: string) => Promise<void> | void;
  now?: () => number;
}

/**
 * 纯正文提取工具：剥离可选 YAML Frontmatter、首行 `# YYYY-MM-DD ...` 标题与 `\n---` 之后的「雪菜小记」区块，
 * 仅保留上半部分干净的用户第一人称日记草稿，方便 1 秒粘贴进 Diarium 或两阶段编辑。
 */
export function extractPureDiaryDraft(contentMd: string): string {
  let text = String(contentMd ?? "").replace(/\r\n/g, "\n");
  // 若包含标准 YAML Frontmatter（以 --- 开头并有闭合 ---），先剥离头部
  if (/^---[ \t]*\n/.test(text)) {
    const fmEnd = text.search(/\n---[ \t]*(?:\n|$)/);
    if (fmEnd !== -1) {
      text = text.slice(fmEnd).replace(/^\n---[ \t]*\n?/, "");
    }
  }
  text = text.replace(/^\s*#[^\n]*\n+/, "");
  const sepIdx = text.search(/\n---[ \t]*(?:\n|$)/);
  if (sepIdx !== -1) {
    text = text.slice(0, sepIdx);
  }
  return text.trim();
}

/**
 * 从历史或成品 Markdown 日记中提取「### 雪菜小记」正文（兼容旧库 setsuna_note 列为空的情况）。
 */
export function extractSetsunaNote(contentMd: string): string {
  const text = String(contentMd ?? "").replace(/\r\n/g, "\n");
  const match = text.match(/(?:^|\n)#{1,6}\s*雪菜小记[ \t]*\n+([\s\S]*)$/);
  if (!match) return "";
  let note = match[1];
  const appendIdx = note.search(/\n##\s*【深夜补记】/);
  if (appendIdx !== -1) {
    note = note.slice(0, appendIdx);
  }
  return note.trim();
}

/**
 * 对比初版流水账 V1 与用户最终版 V2，提取实质新增内容（用于沉淀“日记补充”事件卡）。
 */
export function extractSubstantialDiaryAdditions(v1: string, v2: string): string | null {
  const norm1 = v1.replace(/\s+/g, " ").trim();
  const norm2 = v2.replace(/\s+/g, " ").trim();
  if (!norm2 || norm1 === norm2) return null;

  const normalizeSeg = (s: string): string =>
    s.replace(/[\s，,。\.！!？?、；;：:"'“”‘’（）()\[\]【】《》\-—~～]/g, "");
  const norm1Compact = normalizeSeg(norm1);

  const segments = v2
    .replace(/\r\n/g, "\n")
    .split(/[\n。！？!?]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);

  const addedSegments: string[] = [];
  for (const seg of segments) {
    const compact = normalizeSeg(seg);
    if (compact.length < 4) continue;
    if (!norm1Compact.includes(compact)) {
      addedSegments.push(seg);
    }
  }

  const addedText = addedSegments.join("；").replace(/\s+/g, " ").trim();
  const addedCompactLen = normalizeSeg(addedText).length;
  const charDiff = Math.abs(norm2.length - norm1.length);

  if (addedCompactLen >= 10 || (addedText.length > 0 && charDiff >= 15)) {
    return addedText.slice(0, 130);
  }
  if (!norm1 && norm2.length >= 12) {
    return norm2.slice(0, 130);
  }
  return null;
}

/**
 * 每日实用第一人称日记草稿 + 雪菜小记管线：
 * - 逻辑日按北京时间 04:00 -> 次日 04:00 切分；
 * - 两段式结构：
 *   上半段：用户的第一人称口语流水账草稿（严格忠实于当日聊天，禁编造/鸡汤/文艺腔）；
 *   下半段（受 diary.include_setsuna_note 开关控制，默认开启）：`\n\n---\n\n### 雪菜小记\n\n` + 雪菜温暖批注；
 * - 三路触发 + 幂等防覆盖（保留【深夜补记】无损追加）；
 * - 经 owner_private 禁称“春希”硬拦网 -> 写 diaries 表 + 原子导出 data/diaries/YYYY-MM-DD.md + 沉淀当日事件卡。
 */
export class DiaryService {
  private readonly stateDb: StateDb;
  private readonly agyClient: AgyClient;
  private readonly diaryDir: string;
  private diaryModel: string;
  private autoGoodnightEnabled: boolean;
  private fallbackHourCst: number;
  private minTurns: number;
  private appendMinTurns: number;
  private includeSetsunaNote: boolean;
  private readonly rewriteClient?: NameRewriteClient;
  private readonly onDiaryCompleted?: (logicDate: string) => Promise<void> | void;
  private readonly now: () => number;
  private schedulerTimer: ReturnType<typeof setInterval> | null = null;
  private lastScheduledRunDate: string | null = null;

  constructor(options: DiaryServiceOptions) {
    this.stateDb = options.stateDb;
    this.agyClient = options.agyClient;
    this.diaryDir = options.diaryDir;
    this.diaryModel = options.diaryModel ?? "gemini-4-neon-medium";
    this.autoGoodnightEnabled = options.autoGoodnightEnabled ?? true;
    this.fallbackHourCst = options.fallbackHourCst ?? 4;
    this.minTurns = options.minTurns ?? 3;
    this.appendMinTurns = options.appendMinTurns ?? 4;
    this.includeSetsunaNote = options.includeSetsunaNote ?? true;
    this.rewriteClient = options.rewriteClient;
    this.onDiaryCompleted = options.onDiaryCompleted;
    this.now = options.now ?? (() => Date.now());
  }

  public getDiaryDir(): string {
    return this.diaryDir;
  }

  public setDiaryModel(model: string): void {
    if (model.trim()) this.diaryModel = model.trim();
  }

  public updateSettings(cfg: {
    diaryModel?: string;
    autoGoodnightEnabled?: boolean;
    fallbackHourCst?: number;
    minTurns?: number;
    appendMinTurns?: number;
    includeSetsunaNote?: boolean;
  }): void {
    if (cfg.diaryModel && cfg.diaryModel.trim()) this.diaryModel = cfg.diaryModel.trim();
    if (cfg.autoGoodnightEnabled !== undefined) this.autoGoodnightEnabled = cfg.autoGoodnightEnabled;
    if (cfg.fallbackHourCst !== undefined) {
      this.fallbackHourCst = Math.min(23, Math.max(0, Math.round(cfg.fallbackHourCst)));
    }
    if (cfg.minTurns !== undefined) this.minTurns = Math.min(20, Math.max(1, Math.round(cfg.minTurns)));
    if (cfg.appendMinTurns !== undefined) {
      this.appendMinTurns = Math.min(20, Math.max(1, Math.round(cfg.appendMinTurns)));
    }
    if (cfg.includeSetsunaNote !== undefined) {
      this.includeSetsunaNote = cfg.includeSetsunaNote;
    }
  }

  public startScheduler(): void {
    if (this.schedulerTimer) return;
    this.schedulerTimer = setInterval(() => {
      const ms = this.now();
      const parts = getBeijingParts(ms);
      // 每天北京时间 fallbackHourCst（默认 04:00）兜底结算前一个逻辑日
      if (parts.hour === this.fallbackHourCst && parts.minute < 5) {
        const yesterdayLogicDate = getLogicDate(ms - 2 * 60 * 60 * 1000);
        if (this.lastScheduledRunDate !== yesterdayLogicDate) {
          this.lastScheduledRunDate = yesterdayLogicDate;
          void this.trigger("scheduled_0400", { logicDate: yesterdayLogicDate, nowMs: ms });
        }
      }
    }, 60_000);
    this.schedulerTimer.unref?.();
  }

  public stopScheduler(): void {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  public async trigger(
    source: DiaryTriggerSource,
    opts?: { logicDate?: string; nowMs?: number; hasNightmare?: boolean; forceRegenerate?: boolean },
  ): Promise<DiaryGenerateResult> {
    const nowMs = opts?.nowMs ?? this.now();
    const logicDate = opts?.logicDate ?? getLogicDate(nowMs);
    if (source === "goodnight" && !this.autoGoodnightEnabled) {
      return { action: "skipped", logicDate, reason: "auto_goodnight_disabled" };
    }
    const existing = this.stateDb.getDiary(logicDate);
    const shouldForceRegenerate = source === "manual" && opts?.forceRegenerate === true;

    if (!existing || shouldForceRegenerate) {
      const userTurnCount = this.stateDb.countUserTurnsByLogicDate("owner_private", logicDate);
      if (source !== "manual" && userTurnCount < this.minTurns) {
        return {
          action: "skipped",
          logicDate,
          reason: `turns_below_min(${userTurnCount}<${this.minTurns})`,
        };
      }
      if (userTurnCount === 0) {
        return { action: "skipped", logicDate, reason: "no_turns_today" };
      }

      const turns = this.stateDb.getRpTurnsByLogicDate("owner_private", logicDate);
      const transcript = turns
        .map((t) => `${t.role === "assistant" ? "雪菜" : "我"}：${t.content}`)
        .join("\n");

      // 上半段：用户的第一人称口语流水账草稿（严格对齐 Diarium 风格，禁编造/鸡汤/文艺腔）
      const draftPrompt =
        `请根据下面 ${logicDate} 当天的聊天记录，帮用户整理一份「我」的第一人称日常日记草稿（供直接粘贴进 Diarium 日记本）。\n` +
        `【严格写作要求】\n` +
        `1. 以“我”的第一人称口语撰写，一件事一短段（每段 1–2 句自然大白话，如起床、上课、折腾技术、看番、发过的照片与链接、吐槽、突发新想法、下一步计划等）。\n` +
        `2. 严格忠实于当日聊天记录里用户真实做过或说过的事情，绝对禁止编造未提及的事实、禁止写鸡汤/抒情/文艺腔、禁止塞入纯寒暄套话。\n` +
        `3. 篇幅随当天事情多少自然落在约 100–350 字（事少就简短三四段，事多自然展开）。不要输出任何标题（如 # 日期）或开场白，直接输出正文分段。\n\n` +
        `【今日对话记录】\n${transcript}`;

      const draftGen = await this.agyClient.generate({
        prompt: draftPrompt,
        model: this.diaryModel,
        allowSessionReuse: false,
        nowMs,
        traceMeta: { taskType: "diary_v1", scope: "owner_private" },
      });

      const draftChecked = await runPostCheck({
        text: draftGen.text,
        scope: "owner_private",
        rewriteClient: this.rewriteClient,
      });

      const draftV1 = draftChecked.text.replace(/^\s*#[^\n]*\n+/, "").trim();

      // 阶段一：仅生成用户第一人称初版流水账（V1），stage 设为 'draft'，不在阶段一自动生成雪菜小记
      const title = `${logicDate} 雪菜的日记`;
      const contentMd = `# ${title}\n\n${draftV1}\n`;
      this.stateDb.upsertDiary({
        logic_date: logicDate,
        title,
        mood_tag: opts?.hasNightmare ? "微澜" : "温暖",
        has_nightmare: Boolean(opts?.hasNightmare),
        content_md: contentMd,
        draft_v1_md: draftV1,
        setsuna_note: "",
        stage: "draft",
        append_count: 0,
        updated_at: new Date(nowMs).toISOString(),
      });

      const filePath = this.writeMarkdownFile(logicDate, contentMd);

      // 沉淀当日最终事件卡进 rp_memory_cards
      this.stateDb.insertMemoryCard({
        logic_date: logicDate,
        summary: `【日记沉淀】${extractPureDiaryDraft(contentMd).replace(/\s+/g, " ").slice(0, 130)}`,
        tags: ["每日日记"],
        importance: 75,
        created_at: new Date(nowMs).toISOString(),
      });

      await this.onDiaryCompleted?.(logicDate);

      return {
        action: "created",
        logicDate,
        filePath,
        diary: this.stateDb.getDiary(logicDate),
      };
    }

    // 已有日记 -> 幂等防覆盖：仅在补聊足够多时文末追加【深夜补记】
    if (source === "goodnight") {
      return { action: "skipped", logicDate, reason: "already_written_today" };
    }

    const extraUserTurns = this.stateDb.countUserTurnsByLogicDate(
      "owner_private",
      logicDate,
      existing.updated_at,
    );
    const minExtra = source === "manual" ? 1 : this.appendMinTurns;
    if (extraUserTurns < minExtra) {
      return {
        action: "skipped",
        logicDate,
        reason: `extra_turns_below_min(${extraUserTurns}<${minExtra})`,
      };
    }

    const extraTurns = this.stateDb
      .getRpTurnsByLogicDate("owner_private", logicDate)
      .filter((t) => t.created_at > existing.updated_at);
    const extraTranscript = extraTurns
      .map((t) => `${t.role === "assistant" ? "雪菜" : "他"}：${t.content}`)
      .join("\n");

    const appendPrompt =
      `你是小木曾雪菜。今天（${logicDate}）写完日记后，深夜又和恋人多聊了一会儿。` +
      `请以雪菜第一人称写一段简短自然的深夜补记（严禁直呼“春希/春希君/春希くん/北原”）。\n\n` +
      `【深夜新增对话】\n${extraTranscript}`;

    const gen = await this.agyClient.generate({
      prompt: appendPrompt,
      model: this.diaryModel,
      allowSessionReuse: false,
      nowMs,
      traceMeta: { taskType: "diary_v1", scope: "owner_private" },
    });

    const checked = await runPostCheck({
      text: gen.text,
      scope: "owner_private",
      rewriteClient: this.rewriteClient,
    });

    // 严禁覆写原文，严格在原文末尾追加【深夜补记】
    const updatedMd = `${existing.content_md.trimEnd()}\n\n## 【深夜补记】\n\n${checked.text}\n`;
    this.stateDb.upsertDiary({
      logic_date: logicDate,
      title: existing.title,
      mood_tag: existing.mood_tag,
      has_nightmare: existing.has_nightmare === 1 || Boolean(opts?.hasNightmare),
      content_md: updatedMd,
      append_count: existing.append_count + 1,
      updated_at: new Date(nowMs).toISOString(),
    });

    const filePath = this.writeMarkdownFile(logicDate, updatedMd);
    await this.onDiaryCompleted?.(logicDate);
    return {
      action: "appended",
      logicDate,
      filePath,
      diary: this.stateDb.getDiary(logicDate),
    };
  }

  /**
   * 阶段二：对比初版流水账 V1 与用户修改/补充后的最终版 V2，生成「雪菜小记」并定稿（stage = 'finalized'）。
   * 若 V2 相对 V1 有实质新增内容，自动沉淀一条「日记补充」事件卡进 rp_memory_cards（importance = 75）。
   */
  public async generateSetsunaNote(
    logicDate: string,
    finalUserText?: string,
    nowMs = this.now(),
  ): Promise<GenerateSetsunaNoteResult> {
    const existing = this.stateDb.getDiary(logicDate);
    const providedText = typeof finalUserText === "string" ? finalUserText.trim() : "";

    if (!existing && !providedText) {
      return { ok: false, status: 404, error: "Diary not found" };
    }

    const v1 = existing
      ? (existing.draft_v1_md ?? extractPureDiaryDraft(existing.content_md)).trim()
      : "";
    const v2 = providedText || (existing ? extractPureDiaryDraft(existing.content_md) : "");

    if (!v2) {
      return { ok: false, status: 400, error: "Diary user_text is empty" };
    }

    const setsunaPrompt =
      `你是小木曾雪菜。现在是 ${logicDate} 的两阶段日记收尾时刻。\n` +
      `下面给你两份文本：\n` +
      `1. 【修改前初稿 V1】：你原本根据今天白天聊天知道的内容；\n` +
      `2. 【用户定稿正文 V2】：对方亲自修改、润色或补充后的最终日记。\n\n` +
      `请你仔细对比 V1 与 V2，留意对方修改或补充了哪些白天没和你说过的新事情、小细节或真实心情，然后以雪菜的真实口吻写一段 120–260 字的「雪菜小记」。\n` +
      `【风格与红线】\n` +
      `1. 去讨好、自然克制、细腻真诚，像熟悉彼此的恋人睡前留下的随笔批注，不要夸张彩虹屁，不要刻意煽情或鸡汤。\n` +
      `2. 严禁使用任何 Markdown 粗体（**）、列表符号（- / * / 1.）、标题（### 雪菜小记）或分隔线（---），直接输出纯文本段落。\n` +
      `3. 绝对禁止直呼“春希/春希君/春希くん/北原”。\n\n` +
      `【修改前初稿 V1】\n${v1 || "（今天此前尚未生成初稿，这是对方直接写下的日记）"}\n\n` +
      `【用户定稿正文 V2】\n${v2}`;

    const setsunaGen = await this.agyClient.generate({
      prompt: setsunaPrompt,
      model: this.diaryModel,
      allowSessionReuse: false,
      nowMs,
      traceMeta: { taskType: "diary_setsuna_note", scope: "owner_private" },
    });

    const setsunaChecked = await runPostCheck({
      text: setsunaGen.text,
      scope: "owner_private",
      rewriteClient: this.rewriteClient,
    });

    const cleanNote = setsunaChecked.text
      .replace(/^\s*---\s*\n+/g, "")
      .replace(/^\s*#{1,6}\s*雪菜小记\s*\n+/g, "")
      .trim();

    const title = existing?.title ?? `${logicDate} 雪菜的日记`;
    const contentMd = `# ${title}\n\n${v2}\n\n---\n\n### 雪菜小记\n\n${cleanNote}\n`;
    const updatedAt = new Date(nowMs).toISOString();

    this.stateDb.upsertDiary({
      logic_date: logicDate,
      title,
      mood_tag: existing?.mood_tag ?? "温暖",
      has_nightmare: existing ? existing.has_nightmare === 1 : false,
      content_md: contentMd,
      draft_v1_md: v1,
      setsuna_note: cleanNote,
      stage: "finalized",
      append_count: existing?.append_count ?? 0,
      updated_at: updatedAt,
    });

    const filePath = this.writeMarkdownFile(logicDate, contentMd);

    let addedMemoryCardId: number | undefined;
    const additionSummary = extractSubstantialDiaryAdditions(v1, v2);
    if (additionSummary) {
      addedMemoryCardId = this.stateDb.insertMemoryCard({
        logic_date: logicDate,
        summary: `【日记补充】${additionSummary}`,
        tags: ["日记补充", "每日日记"],
        importance: 75,
        created_at: updatedAt,
      });
    }

    return {
      ok: true,
      filePath,
      addedMemoryCardId,
      diary: {
        logic_date: logicDate,
        stage: "finalized",
        draft_v1_md: v1,
        pure_user_text: v2,
        setsuna_note: cleanNote,
        content_md: contentMd,
        updated_at: updatedAt,
      },
    };
  }

  /**
   * 网页端在线编辑保存：更新 SQLite diaries 表并原子同步写回 YYYY-MM-DD.md。
   */
  public saveEditedDiary(
    logicDate: string,
    contentMd: string,
    nowMs = this.now(),
  ): { diary: DiaryRow; filePath: string } {
    const existing = this.stateDb.getDiary(logicDate);
    const updatedAt = new Date(nowMs).toISOString();
    this.stateDb.upsertDiary({
      logic_date: logicDate,
      title: existing?.title ?? `${logicDate} 雪菜的日记`,
      mood_tag: existing?.mood_tag ?? "温暖",
      has_nightmare: existing ? existing.has_nightmare === 1 : false,
      content_md: contentMd,
      append_count: existing?.append_count ?? 0,
      updated_at: updatedAt,
    });
    const filePath = this.writeMarkdownFile(logicDate, contentMd);
    const saved = this.stateDb.getDiary(logicDate)!;
    return { diary: saved, filePath };
  }

  /**
   * 删除指定逻辑日日记（删 SQLite diaries 记录 + 删本地 diaries/YYYY-MM-DD.md），
   * 绝对不删 rp_turns 原始聊天记录。
   */
  public deleteDiary(logicDate: string): boolean {
    const deletedDb = this.stateDb.deleteDiary(logicDate);
    const filePath = path.join(this.diaryDir, `${logicDate}.md`);
    let deletedFile = false;
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
        deletedFile = true;
      } catch {
        // ignore unlink race
      }
    }
    return deletedDb || deletedFile;
  }

  public writeMarkdownFile(logicDate: string, contentMd: string): string {
    if (!fs.existsSync(this.diaryDir)) {
      fs.mkdirSync(this.diaryDir, { recursive: true });
    }
    const filePath = path.join(this.diaryDir, `${logicDate}.md`);
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, contentMd, "utf8");
    fs.renameSync(tmpPath, filePath);
    return filePath;
  }
}
