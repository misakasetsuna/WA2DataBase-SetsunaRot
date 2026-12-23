import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { decodeFloat16Blob, normalizeInPlace } from "./float16.js";
import { buildFtsOrQuery } from "./ftsTokenizer.js";

export type KbLayer = "L1_REALITY" | "L2_NIGHTMARE" | "L3_EXCLUDED";

export interface KbLoadStats {
  kbPath: string;
  loadTimeMs: number;
  heapDeltaBytes: number;
  rssDeltaBytes: number;
  sceneVectorsCount: number;
  styleVectorsCount: number;
  embeddingDim: number;
  meta: Record<string, string>;
}

export interface SceneResult {
  chunk_id: string;
  scene_id: string;
  doc_id: string;
  prev_chunk_id: string | null;
  next_chunk_id: string | null;
  layer: KbLayer;
  setsuna_knowledge: string;
  timeline_order: number;
  date_label: string;
  location: string;
  pov_character: string;
  characters: string[];
  key_entities: string[];
  emotion_tone: string;
  safety_level: string;
  summary: string;
  zh_text: string;
  ja_text: string;
  score: number;
  retrieval_mode: "hybrid" | "vector" | "fts_only";
}

export interface SongRpResult {
  song_id: string;
  layer: "L1_REALITY";
  title_ja: string;
  title_zh: string;
  aliases: string[];
  in_universe: Record<string, unknown>;
  lyrics_zh: string;
}

export interface SongOmniscientResult {
  song_id: string;
  layer: KbLayer;
  title_ja: string;
  title_zh: string;
  aliases: string[];
  in_universe: Record<string, unknown>;
  out_of_universe: Record<string, unknown>;
  lyrics_zh: string;
  lyrics_ja: string;
}

export interface LorebookEntryResult {
  entry_id: string;
  title: string;
  category: string;
  layer: KbLayer;
  primary_keys: string[];
  aliases: string[];
  priority: number;
  sticky_turns: number;
  prevent_further_recursion: boolean;
  content: string;
  matched_hop: 0 | 1;
}

export interface StyleLineResult {
  line_id: string;
  chunk_id: string;
  context_prompt: string;
  setsuna_reply_sanitized: string;
  emotion_tone: string;
  topic_tag: string;
  score: number;
}

interface RawSceneRow {
  chunk_id: string;
  scene_id: string;
  doc_id: string;
  prev_chunk_id: string | null;
  next_chunk_id: string | null;
  layer: KbLayer;
  setsuna_knowledge: string;
  timeline_order: number;
  date_label: string;
  location: string;
  pov_character: string;
  characters_json: string;
  key_entities_json: string;
  emotion_tone: string;
  safety_level: string;
  summary: string;
  zh_text: string;
  ja_text: string;
}

interface RawLorebookRow {
  entry_id: string;
  title: string;
  category: string;
  layer: KbLayer;
  primary_keys_json: string;
  aliases_json: string;
  priority: number;
  sticky_turns: number;
  prevent_further_recursion: number;
  content: string;
}

interface RawSongRow {
  song_id: string;
  layer: KbLayer;
  title_ja: string;
  title_zh: string;
  aliases_json: string;
  in_universe_json: string;
  out_of_universe_json: string;
  lyrics_zh: string;
  lyrics_ja: string;
}

interface RawStyleLineRow {
  line_id: string;
  chunk_id: string;
  context_prompt: string;
  setsuna_reply_sanitized: string;
  emotion_tone: string;
  topic_tag: string;
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function estimateTokens(text: string): number {
  // 中文为主的文本按约 1 汉字 ≈ 1 token（保守估算，避免超预算）
  return Math.ceil(text.length * 0.9);
}

/**
 * Node.js 只读知识库适配器（零侵入挂库）：
 * - 强制 fileMustExist + readOnly: true
 * - 启动时将 scenes.embedding_f16 与 style_lines.embedding_f16 解包载入 Float32Array 内存矩阵
 * - 硬前置 SQL 过滤 + intimate 原文硬清空 + 歌曲 L1 第四面墙物理剥离 + 无感纯 FTS5 降级
 */
export class KbReader {
  public readonly kbPath: string;
  public readonly stats: KbLoadStats;

  private readonly db: DatabaseSync;
  private closed = false;

  private readonly embeddingDim: number;
  private readonly sceneVectorById = new Map<string, number>();
  private readonly sceneIds: string[] = [];
  private readonly sceneMatrix: Float32Array;

  private readonly styleVectorById = new Map<string, number>();
  private readonly styleIds: string[] = [];
  private readonly styleMatrix: Float32Array;
  private readonly docTitleById = new Map<string, string>();

  constructor(kbPath: string) {
    if (!fs.existsSync(kbPath)) {
      throw new Error(`KbReader: SQLite knowledge base file does not exist: ${kbPath}`);
    }
    this.kbPath = kbPath;

    const startTime = performance.now();
    const memBefore = process.memoryUsage();

    // 强制只读打开（node:sqlite readOnly: true，配合上方 fileMustExist 校验）
    this.db = new DatabaseSync(kbPath, { readOnly: true });

    const metaRows = this.db
      .prepare("SELECT key, value FROM kb_meta")
      .all() as Array<{ key: string; value: string }>;
    const meta: Record<string, string> = {};
    for (const r of metaRows) {
      meta[r.key] = r.value;
    }

    // 载入 docs.title 映射，供考据模式输出人类可读篇名（不暴露内部 ID / 层级标签）
    try {
      const docRows = this.db
        .prepare("SELECT doc_id, title FROM docs")
        .all() as Array<{ doc_id: string; title: string }>;
      for (const d of docRows) {
        this.docTitleById.set(d.doc_id, d.title);
      }
    } catch {
      // 兼容缺少 docs 表的极简库
    }

    // 载入 scenes.embedding_f16 -> 连续 Float32Array 矩阵（每行 L2 归一化）
    const sceneVecRows = this.db
      .prepare("SELECT chunk_id, embedding_f16 FROM scenes ORDER BY rowid")
      .all() as Array<{ chunk_id: string; embedding_f16: Uint8Array }>;

    const inferredDim =
      sceneVecRows.length > 0
        ? Math.floor(sceneVecRows[0].embedding_f16.byteLength / 2)
        : Number(meta.embedding_dim) || 1024;
    this.embeddingDim = inferredDim;

    this.sceneMatrix = new Float32Array(sceneVecRows.length * this.embeddingDim);
    for (let i = 0; i < sceneVecRows.length; i += 1) {
      const row = sceneVecRows[i];
      const vec = normalizeInPlace(decodeFloat16Blob(row.embedding_f16));
      this.sceneMatrix.set(vec.subarray(0, this.embeddingDim), i * this.embeddingDim);
      this.sceneVectorById.set(row.chunk_id, i);
      this.sceneIds.push(row.chunk_id);
    }

    // 载入 style_lines.embedding_f16 -> 连续 Float32Array 矩阵
    const styleVecRows = this.db
      .prepare("SELECT line_id, embedding_f16 FROM style_lines ORDER BY rowid")
      .all() as Array<{ line_id: string; embedding_f16: Uint8Array }>;

    this.styleMatrix = new Float32Array(styleVecRows.length * this.embeddingDim);
    for (let i = 0; i < styleVecRows.length; i += 1) {
      const row = styleVecRows[i];
      const vec = normalizeInPlace(decodeFloat16Blob(row.embedding_f16));
      this.styleMatrix.set(vec.subarray(0, this.embeddingDim), i * this.embeddingDim);
      this.styleVectorById.set(row.line_id, i);
      this.styleIds.push(row.line_id);
    }

    const memAfter = process.memoryUsage();
    const loadTimeMs = performance.now() - startTime;

    this.stats = {
      kbPath,
      loadTimeMs,
      heapDeltaBytes: memAfter.heapUsed - memBefore.heapUsed,
      rssDeltaBytes: memAfter.rss - memBefore.rss,
      sceneVectorsCount: sceneVecRows.length,
      styleVectorsCount: styleVecRows.length,
      embeddingDim: this.embeddingDim,
      meta,
    };
  }

  public isClosed(): boolean {
    return this.closed;
  }

  public close(): void {
    if (!this.closed) {
      this.closed = true;
      this.db.close();
    }
  }

  public getEmbeddingDim(): number {
    return this.embeddingDim;
  }

  public getDocTitle(docId: string): string {
    return this.docTitleById.get(docId) ?? "原作剧本";
  }

  public getCanonAnchors(): Array<{ anchor_id: string; title: string; content: string }> {
    return this.db
      .prepare("SELECT anchor_id, title, content FROM canon_anchors ORDER BY rowid ASC")
      .all() as Array<{ anchor_id: string; title: string; content: string }>;
  }

  /**
   * 仅供单测/诊断读取已解包的场景单位向量（不暴露写权限）。
   */
  public getSceneVector(chunkId: string): Float32Array | null {
    const idx = this.sceneVectorById.get(chunkId);
    if (idx === undefined) return null;
    const offset = idx * this.embeddingDim;
    return this.sceneMatrix.slice(offset, offset + this.embeddingDim);
  }

  /**
   * RP 真实记忆检索：
   * 硬前置 SQL 过滤：WHERE layer = 'L1_REALITY' AND setsuna_knowledge IN ('FIRSTHAND', 'HEARD_LATER')
   * 遇 safety_level = 'intimate' 代码层强制清空 zh_text / ja_text，只返 summary。
   */
  public searchRealityScenes(
    keywords: string[],
    queryVec?: Float32Array | number[] | null,
    topK = 3,
  ): SceneResult[] {
    const whereClause =
      "s.layer = 'L1_REALITY' AND s.setsuna_knowledge IN ('FIRSTHAND', 'HEARD_LATER')";
    return this.searchScenesWithFilter({
      whereClause,
      keywords,
      queryVec,
      topK,
      maskIntimate: true,
      includeJa: false,
    });
  }

  /**
   * 噩梦碎片检索：
   * 硬前置 SQL 过滤：WHERE layer = 'L2_NIGHTMARE'
   * 同样执行 intimate 原文硬清空。
   */
  public searchNightmareScenes(
    keywords: string[],
    queryVec?: Float32Array | number[] | null,
    topK = 1,
  ): SceneResult[] {
    const whereClause = "s.layer = 'L2_NIGHTMARE'";
    return this.searchScenesWithFilter({
      whereClause,
      keywords,
      queryVec,
      topK,
      maskIntimate: true,
      includeJa: false,
    });
  }

  /**
   * 考据专用上帝视角检索：全开 L1+L2+L3，支持保留原文与日文对照。
   */
  public searchOmniscientScenes(
    keywords: string[],
    queryVec?: Float32Array | number[] | null,
    topK = 5,
    includeJa = true,
  ): SceneResult[] {
    return this.searchScenesWithFilter({
      whereClause: "1 = 1",
      keywords,
      queryVec,
      topK,
      maskIntimate: false,
      includeJa,
    });
  }

  /**
   * 考据模式展开前后场邻居。
   */
  public getNeighbors(
    chunkId: string,
    includeJa = true,
  ): { prev: SceneResult | null; current: SceneResult | null; next: SceneResult | null } {
    const fetchById = (id: string | null): SceneResult | null => {
      if (!id) return null;
      const row = this.db
        .prepare(
          `SELECT chunk_id, scene_id, doc_id, prev_chunk_id, next_chunk_id,
                  layer, setsuna_knowledge, timeline_order, date_label, location,
                  pov_character, characters_json, key_entities_json, emotion_tone,
                  safety_level, summary, zh_text, ja_text
           FROM scenes WHERE chunk_id = ?`,
        )
        .get(id) as unknown as RawSceneRow | undefined;
      if (!row) return null;
      return this.mapSceneRow(row, 1, "fts_only", false, includeJa);
    };

    const current = fetchById(chunkId);
    if (!current) {
      return { prev: null, current: null, next: null };
    }
    return {
      prev: fetchById(current.prev_chunk_id),
      current,
      next: fetchById(current.next_chunk_id),
    };
  }

  /**
   * 歌曲检索：
   * - RP 模式（isOmniscient=false）：硬前置 WHERE layer = 'L1_REALITY'，且物理剥离 out_of_universe_json 与 lyrics_ja；
   * - 考据模式（isOmniscient=true）：全开所有层与字段。
   */
  public searchSongs(query: string, isOmniscient: false): SongRpResult[];
  public searchSongs(query: string, isOmniscient: true): SongOmniscientResult[];
  public searchSongs(
    query: string,
    isOmniscient = false,
  ): Array<SongRpResult | SongOmniscientResult> {
    const ftsQuery = buildFtsOrQuery([query]);
    const layerFilter = isOmniscient ? "1 = 1" : "s.layer = 'L1_REALITY'";

    let rows: RawSongRow[] = [];
    if (ftsQuery) {
      try {
        rows = this.db
          .prepare(
            `SELECT s.song_id, s.layer, s.title_ja, s.title_zh, s.aliases_json,
                    s.in_universe_json, s.out_of_universe_json, s.lyrics_zh, s.lyrics_ja
             FROM songs s
             JOIN songs_fts f ON f.song_id = s.song_id
             WHERE ${layerFilter} AND songs_fts MATCH ?
             ORDER BY bm25(songs_fts) ASC
             LIMIT 10`,
          )
          .all(ftsQuery) as unknown as RawSongRow[];
      } catch {
        rows = [];
      }
    }

    if (rows.length === 0 && query.trim()) {
      const like = `%${query.trim()}%`;
      rows = this.db
        .prepare(
          `SELECT s.song_id, s.layer, s.title_ja, s.title_zh, s.aliases_json,
                  s.in_universe_json, s.out_of_universe_json, s.lyrics_zh, s.lyrics_ja
           FROM songs s
           WHERE ${layerFilter}
             AND (s.title_zh LIKE ? OR s.title_ja LIKE ? OR s.aliases_json LIKE ? OR s.lyrics_zh LIKE ?)
           LIMIT 10`,
        )
        .all(like, like, like, like) as unknown as RawSongRow[];
    }

    if (!isOmniscient) {
      // RP 模式：物理剥离 out_of_universe_json 与 lyrics_ja（返回对象不含这两个键）
      return rows.map((r): SongRpResult => ({
        song_id: r.song_id,
        layer: "L1_REALITY",
        title_ja: r.title_ja,
        title_zh: r.title_zh,
        aliases: safeJsonParse<string[]>(r.aliases_json, []),
        in_universe: safeJsonParse<Record<string, unknown>>(r.in_universe_json, {}),
        lyrics_zh: r.lyrics_zh,
      }));
    }

    return rows.map((r): SongOmniscientResult => ({
      song_id: r.song_id,
      layer: r.layer,
      title_ja: r.title_ja,
      title_zh: r.title_zh,
      aliases: safeJsonParse<string[]>(r.aliases_json, []),
      in_universe: safeJsonParse<Record<string, unknown>>(r.in_universe_json, {}),
      out_of_universe: safeJsonParse<Record<string, unknown>>(r.out_of_universe_json, {}),
      lyrics_zh: r.lyrics_zh,
      lyrics_ja: r.lyrics_ja,
    }));
  }

  /**
   * Lorebook 精确关键词扫描：
   * - 匹配 primary_keys + aliases
   * - 支持 maxHops=1 有限递归（遇 prevent_further_recursion === 1 终止该条目向外递归）
   * - 按 priority 降序截断在 tokenBudget（默认 450）以内
   */
  public scanLorebook(
    recentTexts: string[],
    layers: KbLayer[] = ["L1_REALITY"],
    maxHops = 1,
    tokenBudget = 450,
  ): LorebookEntryResult[] {
    if (layers.length === 0 || recentTexts.length === 0) return [];
    const placeholders = layers.map(() => "?").join(", ");
    const rows = this.db
      .prepare(
        `SELECT entry_id, title, category, layer, primary_keys_json, aliases_json,
                priority, sticky_turns, prevent_further_recursion, content
         FROM lorebook_entries
         WHERE layer IN (${placeholders})
         ORDER BY priority DESC`,
      )
      .all(...layers) as unknown as RawLorebookRow[];

    const parsed = rows.map((r) => {
      const primaryKeys = safeJsonParse<string[]>(r.primary_keys_json, []);
      const aliases = safeJsonParse<string[]>(r.aliases_json, []);
      const allKeys = [...primaryKeys, ...aliases]
        .map((k) => k.trim())
        .filter((k) => k.length > 0);
      return {
        raw: r,
        primaryKeys,
        aliases,
        allKeysLower: allKeys.map((k) => k.toLowerCase()),
      };
    });

    const matchesText = (haystackLower: string, keysLower: string[]): boolean => {
      for (const k of keysLower) {
        if (haystackLower.includes(k)) return true;
      }
      return false;
    };

    const matchedMap = new Map<string, LorebookEntryResult>();
    const hop0Haystack = recentTexts.join("\n").toLowerCase();

    // Hop 0: 直接扫描最近对话文本
    const hop0ExpandableContents: string[] = [];
    for (const item of parsed) {
      if (matchesText(hop0Haystack, item.allKeysLower)) {
        const pfr = item.raw.prevent_further_recursion === 1;
        matchedMap.set(item.raw.entry_id, {
          entry_id: item.raw.entry_id,
          title: item.raw.title,
          category: item.raw.category,
          layer: item.raw.layer,
          primary_keys: item.primaryKeys,
          aliases: item.aliases,
          priority: item.raw.priority,
          sticky_turns: item.raw.sticky_turns,
          prevent_further_recursion: pfr,
          content: item.raw.content,
          matched_hop: 0,
        });
        // 遇 prevent_further_recursion 则终止递归扩展
        if (!pfr) {
          hop0ExpandableContents.push(item.raw.content);
        }
      }
    }

    // Hop 1: 有限 1 跳递归
    if (maxHops >= 1 && hop0ExpandableContents.length > 0) {
      const hop1Haystack = hop0ExpandableContents.join("\n").toLowerCase();
      for (const item of parsed) {
        if (matchedMap.has(item.raw.entry_id)) continue;
        if (matchesText(hop1Haystack, item.allKeysLower)) {
          matchedMap.set(item.raw.entry_id, {
            entry_id: item.raw.entry_id,
            title: item.raw.title,
            category: item.raw.category,
            layer: item.raw.layer,
            primary_keys: item.primaryKeys,
            aliases: item.aliases,
            priority: item.raw.priority,
            sticky_turns: item.raw.sticky_turns,
            prevent_further_recursion: item.raw.prevent_further_recursion === 1,
            content: item.raw.content,
            matched_hop: 1,
          });
        }
      }
    }

    // 按 priority 降序（同 priority 优先 hop 0），按 tokenBudget 截断
    const sorted = Array.from(matchedMap.values()).sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return a.matched_hop - b.matched_hop;
    });

    const selected: LorebookEntryResult[] = [];
    let usedTokens = 0;
    for (const entry of sorted) {
      const cost = estimateTokens(`${entry.title}\n${entry.content}`);
      if (selected.length > 0 && usedTokens + cost > tokenBudget) {
        continue;
      }
      if (usedTokens + cost <= tokenBudget || selected.length === 0) {
        selected.push(entry);
        usedTokens += cost;
      }
    }
    return selected;
  }

  /**
   * 采样雪菜原声台词（仅读 setsuna_reply_sanitized，绝不暴露含“春希”的原句）。
   */
  public sampleStyleLines(
    emotionTone?: string | null,
    queryVec?: Float32Array | number[] | null,
    topK = 3,
  ): StyleLineResult[] {
    let rows: RawStyleLineRow[];
    if (emotionTone && emotionTone.trim() !== "") {
      rows = this.db
        .prepare(
          `SELECT line_id, chunk_id, context_prompt, setsuna_reply_sanitized, emotion_tone, topic_tag
           FROM style_lines
           WHERE emotion_tone = ?`,
        )
        .all(emotionTone.trim()) as unknown as RawStyleLineRow[];
      if (rows.length < topK) {
        const allRows = this.db
          .prepare(
            `SELECT line_id, chunk_id, context_prompt, setsuna_reply_sanitized, emotion_tone, topic_tag
             FROM style_lines`,
          )
          .all() as unknown as RawStyleLineRow[];
        const existing = new Set(rows.map((r) => r.line_id));
        for (const r of allRows) {
          if (!existing.has(r.line_id)) rows.push(r);
        }
      }
    } else {
      rows = this.db
        .prepare(
          `SELECT line_id, chunk_id, context_prompt, setsuna_reply_sanitized, emotion_tone, topic_tag
           FROM style_lines`,
        )
        .all() as unknown as RawStyleLineRow[];
    }

    const qUnit = this.prepareQueryVector(queryVec);
    const scored: StyleLineResult[] = rows.map((r) => {
      const emotionBonus =
        emotionTone && r.emotion_tone === emotionTone.trim() ? 0.25 : 0;
      let sim = 0;
      if (qUnit) {
        const idx = this.styleVectorById.get(r.line_id);
        if (idx !== undefined) {
          sim = this.dotRow(this.styleMatrix, idx, qUnit);
        }
      }
      return {
        line_id: r.line_id,
        chunk_id: r.chunk_id,
        context_prompt: r.context_prompt,
        setsuna_reply_sanitized: r.setsuna_reply_sanitized,
        emotion_tone: r.emotion_tone,
        topic_tag: r.topic_tag,
        score: sim + emotionBonus,
      };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK);
  }

  private searchScenesWithFilter(params: {
    whereClause: string;
    keywords: string[];
    queryVec?: Float32Array | number[] | null;
    topK: number;
    maskIntimate: boolean;
    includeJa: boolean;
  }): SceneResult[] {
    const { whereClause, keywords, queryVec, topK, maskIntimate, includeJa } = params;
    const qUnit = this.prepareQueryVector(queryVec);
    const ftsQuery = buildFtsOrQuery(keywords);

    // 1. FTS5 候选召回（带硬前置 WHERE）
    const ftsRankMap = new Map<string, number>();
    const candidateRows = new Map<string, RawSceneRow>();

    if (ftsQuery) {
      try {
        const ftsRows = this.db
          .prepare(
            `SELECT s.chunk_id, s.scene_id, s.doc_id, s.prev_chunk_id, s.next_chunk_id,
                    s.layer, s.setsuna_knowledge, s.timeline_order, s.date_label, s.location,
                    s.pov_character, s.characters_json, s.key_entities_json, s.emotion_tone,
                    s.safety_level, s.summary, s.zh_text, s.ja_text
             FROM scenes s
             JOIN scenes_fts f ON f.chunk_id = s.chunk_id
             WHERE ${whereClause} AND scenes_fts MATCH ?
             ORDER BY bm25(scenes_fts) ASC
             LIMIT ?`,
          )
          .all(ftsQuery, Math.max(topK * 4, 12)) as unknown as RawSceneRow[];

        ftsRows.forEach((row, idx) => {
          ftsRankMap.set(row.chunk_id, idx + 1);
          candidateRows.set(row.chunk_id, row);
        });
      } catch {
        // FTS5 异常时静默继续
      }
    }

    // 无感纯 FTS5 降级路径：queryVec 为空或不可用时直接返回 FTS5 结果
    if (!qUnit) {
      if (candidateRows.size === 0) {
        // 若连 FTS 关键词也为空，按过滤条件返回前 topK 条兜底
        const fallbackRows = this.db
          .prepare(
            `SELECT s.chunk_id, s.scene_id, s.doc_id, s.prev_chunk_id, s.next_chunk_id,
                    s.layer, s.setsuna_knowledge, s.timeline_order, s.date_label, s.location,
                    s.pov_character, s.characters_json, s.key_entities_json, s.emotion_tone,
                    s.safety_level, s.summary, s.zh_text, s.ja_text
             FROM scenes s
             WHERE ${whereClause}
             ORDER BY s.timeline_order ASC
             LIMIT ?`,
          )
          .all(topK) as unknown as RawSceneRow[];
        return fallbackRows.map((row, idx) =>
          this.mapSceneRow(row, 1 / (60 + idx + 1), "fts_only", maskIntimate, includeJa),
        );
      }

      const ftsResults: SceneResult[] = [];
      for (const [chunkId, row] of candidateRows.entries()) {
        const rank = ftsRankMap.get(chunkId) ?? 999;
        ftsResults.push(
          this.mapSceneRow(row, 1 / (60 + rank), "fts_only", maskIntimate, includeJa),
        );
      }
      ftsResults.sort((a, b) => b.score - a.score);
      return ftsResults.slice(0, topK);
    }

    // 2. 硬前置 SQL 获取允许集合的 chunk_id（绝不先向量召回再过滤！）
    const allowedIdRows = this.db
      .prepare(`SELECT s.chunk_id FROM scenes s WHERE ${whereClause}`)
      .all() as Array<{ chunk_id: string }>;

    const vecScored: Array<{ chunkId: string; sim: number }> = [];
    for (const { chunk_id } of allowedIdRows) {
      const idx = this.sceneVectorById.get(chunk_id);
      if (idx === undefined) continue;
      const sim = this.dotRow(this.sceneMatrix, idx, qUnit);
      vecScored.push({ chunkId: chunk_id, sim });
    }
    vecScored.sort((a, b) => b.sim - a.sim);

    const vecTop = vecScored.slice(0, Math.max(topK * 4, 12));
    const vecRankMap = new Map<string, number>();
    const vecSimMap = new Map<string, number>();
    vecTop.forEach((item, idx) => {
      vecRankMap.set(item.chunkId, idx + 1);
      vecSimMap.set(item.chunkId, item.sim);
    });

    // 补齐向量命中但未在 FTS 命中的行数据
    const missingIds = vecTop
      .map((v) => v.chunkId)
      .filter((id) => !candidateRows.has(id));
    if (missingIds.length > 0) {
      const ph = missingIds.map(() => "?").join(", ");
      const fetched = this.db
        .prepare(
          `SELECT s.chunk_id, s.scene_id, s.doc_id, s.prev_chunk_id, s.next_chunk_id,
                  s.layer, s.setsuna_knowledge, s.timeline_order, s.date_label, s.location,
                  s.pov_character, s.characters_json, s.key_entities_json, s.emotion_tone,
                  s.safety_level, s.summary, s.zh_text, s.ja_text
           FROM scenes s
           WHERE ${whereClause} AND s.chunk_id IN (${ph})`,
        )
        .all(...missingIds) as unknown as RawSceneRow[];
      for (const row of fetched) {
        candidateRows.set(row.chunk_id, row);
      }
    }

    // 3. RRF 混合融合（有 FTS 则 hybrid，无 FTS 则纯 vector）
    const mode: "hybrid" | "vector" = ftsRankMap.size > 0 ? "hybrid" : "vector";
    const results: SceneResult[] = [];
    for (const [chunkId, row] of candidateRows.entries()) {
      const fRank = ftsRankMap.get(chunkId);
      const vRank = vecRankMap.get(chunkId);
      let score = 0;
      if (mode === "hybrid") {
        if (fRank !== undefined) score += 1 / (60 + fRank);
        if (vRank !== undefined) score += 1 / (60 + vRank);
        // 轻微注入余弦相似度打破平局
        score += (vecSimMap.get(chunkId) ?? 0) * 1e-4;
      } else {
        score = vecSimMap.get(chunkId) ?? 0;
      }
      results.push(this.mapSceneRow(row, score, mode, maskIntimate, includeJa));
    }

    results.sort((a, b) => b.score - a.score);
    return results.slice(0, topK);
  }

  private mapSceneRow(
    row: RawSceneRow,
    score: number,
    retrievalMode: "hybrid" | "vector" | "fts_only",
    maskIntimate: boolean,
    includeJa: boolean,
  ): SceneResult {
    const isIntimateMasked = maskIntimate && row.safety_level === "intimate";
    return {
      chunk_id: row.chunk_id,
      scene_id: row.scene_id,
      doc_id: row.doc_id,
      prev_chunk_id: row.prev_chunk_id,
      next_chunk_id: row.next_chunk_id,
      layer: row.layer,
      setsuna_knowledge: row.setsuna_knowledge,
      timeline_order: row.timeline_order,
      date_label: row.date_label,
      location: row.location,
      pov_character: row.pov_character,
      characters: safeJsonParse<string[]>(row.characters_json, []),
      key_entities: safeJsonParse<string[]>(row.key_entities_json, []),
      emotion_tone: row.emotion_tone,
      safety_level: row.safety_level,
      summary: row.summary,
      zh_text: isIntimateMasked ? "" : row.zh_text,
      ja_text: isIntimateMasked || !includeJa ? "" : row.ja_text,
      score,
      retrieval_mode: retrievalMode,
    };
  }

  private prepareQueryVector(
    queryVec?: Float32Array | number[] | null,
  ): Float32Array | null {
    if (!queryVec || queryVec.length !== this.embeddingDim) return null;
    const copy = new Float32Array(this.embeddingDim);
    for (let i = 0; i < this.embeddingDim; i += 1) {
      const v = queryVec[i];
      if (!Number.isFinite(v)) return null;
      copy[i] = v;
    }
    return normalizeInPlace(copy);
  }

  private dotRow(matrix: Float32Array, rowIndex: number, qUnit: Float32Array): number {
    const offset = rowIndex * this.embeddingDim;
    let dot = 0;
    for (let i = 0; i < this.embeddingDim; i += 1) {
      dot += matrix[offset + i] * qUnit[i];
    }
    return dot;
  }
}
