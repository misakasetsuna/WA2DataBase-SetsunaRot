import type { StateDb } from "../db/stateDb.js";
import type { KbReader } from "../kb/kbReader.js";
import type { AgyClient, FallbackLlmClient } from "../llm/agyClient.js";

export const QA_PROMPT_TEMPLATE = `你是《WHITE ALBUM 2》全量考据专家（上帝视角，全开 IC/CC/CODA/AS/访谈/全量歌曲现实信息）。
请严格基于以下检索到的原作资料客观作答，直接给出结论与人类可读的篇名出处，不要扮演角色。
【格式要求】严禁输出 L1_REALITY、L2_NIGHTMARE、L3_EXCLUDED、ic_0001_c01 等任何内部数据库字段/层级标签/编号；严禁使用 QQ 无法渲染的 **加粗** Markdown 星号。

【检索到的原作资料】
{{retrievedContext}}

【用户考据问题】
{{query}}`;

export interface QaHandlerOptions {
  kbReader: KbReader;
  stateDb: StateDb;
  deepseekClient: FallbackLlmClient;
  agyClient: AgyClient;
}

export interface QaAnswerResult {
  replyText: string;
  usedAgy: boolean;
  hitScenesCount: number;
  hitSongsCount: number;
}

/**
 * 上帝视角考据处理器（/wa2 <问题> [--agy] 与 /qa on|off）：
 * - 全开 L1+L2+L3（含 ja_text、前后场 getNeighbors、全量 30 首歌曲现实信息）；
 * - 默认走 DeepSeek 直出并带 `[考据]` 前缀，--agy 时走 agy（不复用 RP 会话）；
 * - 物理不碰 rp_turns、rp_memory_cards、diaries 与 sticky_slots。
 */
export class QaHandler {
  private readonly kbReader: KbReader;
  private readonly stateDb: StateDb;
  private readonly deepseekClient: FallbackLlmClient;
  private readonly agyClient: AgyClient;

  constructor(options: QaHandlerOptions) {
    this.kbReader = options.kbReader;
    this.stateDb = options.stateDb;
    this.deepseekClient = options.deepseekClient;
    this.agyClient = options.agyClient;
  }

  public async answer(params: {
    sessionKey: string;
    query: string;
    useAgy?: boolean;
    recordQaTurn?: boolean;
    nowMs?: number;
  }): Promise<QaAnswerResult> {
    const nowMs = params.nowMs ?? Date.now();
    const keywords = params.query
      .split(/[\s,，。？！?!、]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2)
      .slice(0, 6);

    const scenes = this.kbReader.searchOmniscientScenes(
      keywords.length > 0 ? keywords : [params.query],
      null,
      4,
      true,
    );
    const songs = this.kbReader.searchSongs(params.query, true).slice(0, 3);

    // 展开首条命中场景的前后场邻居，增强考据连贯性
    const neighborBlock =
      scenes.length > 0
        ? this.kbReader.getNeighbors(scenes[0].chunk_id, true)
        : { prev: null, current: null, next: null };

    const contextParts: string[] = [];
    for (const sc of scenes) {
      const docTitle = this.kbReader.getDocTitle(sc.doc_id);
      const locInfo = [sc.date_label, sc.location].filter(Boolean).join(" ").trim();
      contextParts.push(
        `[出处：${docTitle}${locInfo ? ` · ${locInfo}` : ""}]\n摘要：${sc.summary}\n中文：${sc.zh_text.slice(0, 260)}${sc.ja_text ? `\n日文：${sc.ja_text.slice(0, 180)}` : ""}`,
      );
    }
    if (neighborBlock.prev) {
      const prevTitle = this.kbReader.getDocTitle(neighborBlock.prev.doc_id);
      contextParts.push(`[前一场 · ${prevTitle}] ${neighborBlock.prev.summary}`);
    }
    if (neighborBlock.next) {
      const nextTitle = this.kbReader.getDocTitle(neighborBlock.next.doc_id);
      contextParts.push(`[后一场 · ${nextTitle}] ${neighborBlock.next.summary}`);
    }
    for (const song of songs) {
      contextParts.push(
        `[歌曲：${song.title_zh} / ${song.title_ja}]\n现实信息：${JSON.stringify(song.out_of_universe)}\n日文歌词摘录：${song.lyrics_ja.slice(0, 120)}`,
      );
    }

    const history = params.recordQaTurn
      ? this.stateDb
          .getQaTurns(params.sessionKey, 8)
          .map((t) => `${t.role === "assistant" ? "考据助手" : "用户"}：${t.content}`)
          .join("\n")
      : "";

    const prompt =
      `你是《WHITE ALBUM 2》全量考据专家（上帝视角，全开 IC/CC/CODA/AS/访谈/全量歌曲现实信息）。\n` +
      `请严格基于以下检索到的原作资料客观作答，直接给出结论与人类可读的篇名出处，不要扮演角色。\n` +
      `【格式要求】严禁输出 L1_REALITY、L2_NIGHTMARE、L3_EXCLUDED、ic_0001_c01 等任何内部数据库字段/层级标签/编号；严禁使用 QQ 无法渲染的 **加粗** Markdown 星号。\n\n` +
      (history ? `【考据会话上文】\n${history}\n\n` : "") +
      `【检索到的原作资料】\n${contextParts.join("\n\n") || "（未命中具体条目，请如实说明）"}\n\n` +
      `【用户考据问题】\n${params.query}`;

    let rawAnswer: string;
    if (params.useAgy) {
      const gen = await this.agyClient.generate({
        prompt,
        allowSessionReuse: false, // 考据绝不污染 RP 会话
        nowMs,
        traceMeta: { taskType: "qa", scope: params.sessionKey },
      });
      rawAnswer = gen.text;
    } else {
      rawAnswer = await this.deepseekClient.completeText(prompt, {
        taskType: "qa",
        scope: params.sessionKey,
      });
    }

    // 后置净化：剥离 QQ 无法渲染的 ** 星号与意外残留的内部认知层级标签
    const cleanedAnswer = rawAnswer
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/\*\*/g, "")
      .replace(/\b(?:L1_REALITY|L2_NIGHTMARE|L3_EXCLUDED)\b/g, "")
      .trim();

    const replyText = cleanedAnswer.startsWith("[考据]")
      ? cleanedAnswer
      : `[考据] ${cleanedAnswer}`;

    if (params.recordQaTurn) {
      this.stateDb.insertQaTurn(
        params.sessionKey,
        "assistant",
        replyText,
        new Date(nowMs).toISOString(),
      );
    }

    return {
      replyText,
      usedAgy: Boolean(params.useAgy),
      hitScenesCount: scenes.length,
      hitSongsCount: songs.length,
    };
  }
}
