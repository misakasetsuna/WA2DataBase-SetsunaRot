import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const RECALL_STOPWORDS = new Set([
  "今天",
  "刚才",
  "这个",
  "那个",
  "一下",
  "什么",
  "怎么",
  "觉得",
  "然后",
  "可以",
  "真的",
  "还是",
  "已经",
  "没有",
  "不是",
  "就是",
  "因为",
  "所以",
  "如果",
  "但是",
  "虽然",
  "现在",
  "时候",
  "东西",
  "事情",
  "感觉",
  "知道",
  "喜欢",
  "想要",
  "有点",
  "比较",
  "非常",
  "大家",
  "我们",
  "你们",
  "他们",
]);

export function cleanRecallKeywords(keywords: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of keywords) {
    if (typeof raw !== "string") continue;
    const kw = raw.trim();
    if (kw.length < 2) continue;
    const lower = kw.toLowerCase();
    if (RECALL_STOPWORDS.has(kw) || seen.has(lower)) continue;
    seen.add(lower);
    out.push(kw);
    if (out.length >= 12) break;
  }
  return out;
}
import type { StickySlotRecord, StickySlotType } from "../types.js";

export interface RpTurnInput {
  scope: string;
  logic_date: string;
  role: string;
  content: string;
  has_media?: boolean;
  media_url?: string | null;
  is_archived?: boolean;
  created_at?: string;
}

export interface RpTurnRow {
  turn_id: number;
  scope: string;
  logic_date: string;
  role: string;
  content: string;
  has_media: number;
  media_url: string | null;
  is_archived: number;
  created_at: string;
}

export interface QaTurnRow {
  qa_id: number;
  session_key: string;
  role: string;
  content: string;
  created_at: string;
}

export interface ImageCaptionRow {
  md5: string;
  caption: string;
  created_at: string;
}

export interface AuditLogInput {
  scope: string;
  turn_id?: number | null;
  payload: unknown;
  created_at?: string;
}

export interface ReminderInput {
  trigger_at_utc: string;
  cron_expr?: string | null;
  content: string;
  status?: string;
  created_at?: string;
}

export interface MemoryCardRow {
  card_id: number;
  logic_date: string;
  summary: string;
  tags_json: string;
  importance: number;
  created_at: string;
}

export interface ProfileFactRow {
  fact_id: number;
  category: string;
  fact_text: string;
  weight: number;
  updated_at: string;
}

export type DiaryStage = "draft" | "finalized";

export interface DiaryRow {
  logic_date: string;
  title: string;
  mood_tag: string;
  has_nightmare: number;
  content_md: string;
  draft_v1_md: string | null;
  setsuna_note: string | null;
  stage: DiaryStage;
  append_count: number;
  updated_at: string;
}

export interface ReminderRow {
  reminder_id: number;
  trigger_at_utc: string;
  cron_expr: string | null;
  content: string;
  status: string;
  created_at: string;
}

export interface AuditLogRow {
  log_id: number;
  scope: string;
  turn_id: number | null;
  payload_json: string;
  created_at: string;
}

export interface GroupMemoryRow {
  group_id: string;
  summary: string;
  interaction_count: number;
  updated_at: string;
}

export interface GroupMemberMemoryRow {
  group_id: string;
  user_id: string;
  nickname: string;
  profile_text: string;
  updated_at: string;
}

export type PromptTraceChannel = "primary" | "router" | "vision";

export interface PromptTraceInput {
  created_at?: string;
  channel: PromptTraceChannel;
  task_type: string;
  scope?: string;
  model?: string;
  system_prompt?: string;
  user_prompt?: string;
  response_text?: string;
  duration_ms?: number;
  ok?: boolean;
  error_text?: string;
}

export interface PersonaEvolutionNoteRow {
  note_id: number;
  category: string;
  content: string;
  status: "active" | "pending";
  pinned: number;
  confidence: number;
  created_at: string;
  updated_at: string;
}

export interface PromptTraceSummaryRow {
  trace_id: number;
  created_at: string;
  channel: PromptTraceChannel;
  task_type: string;
  scope: string;
  model: string;
  system_chars: number;
  user_chars: number;
  response_chars: number;
  prompt_preview: string;
  duration_ms: number;
  ok: number;
  error_text: string;
}

export interface PromptTraceDetailRow {
  trace_id: number;
  created_at: string;
  channel: PromptTraceChannel;
  task_type: string;
  scope: string;
  model: string;
  system_prompt: string;
  user_prompt: string;
  response_text: string;
  duration_ms: number;
  ok: number;
  error_text: string;
}

export const STATE_DB_SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- 1. Owner 全部私聊记录
CREATE TABLE IF NOT EXISTS rp_turns (
  turn_id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,
  logic_date TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  has_media INTEGER NOT NULL DEFAULT 0,
  media_url TEXT,
  is_archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rp_turns_scope_date ON rp_turns(scope, logic_date, turn_id);

-- 2. 结构化事件卡
CREATE TABLE IF NOT EXISTS rp_memory_cards (
  card_id INTEGER PRIMARY KEY AUTOINCREMENT,
  logic_date TEXT NOT NULL,
  summary TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  importance INTEGER NOT NULL DEFAULT 50,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rp_memory_cards_date ON rp_memory_cards(logic_date, importance DESC);

-- 3. 个人偏好 / 日程 / 近况事实表
CREATE TABLE IF NOT EXISTS user_profile_facts (
  fact_id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL,
  fact_text TEXT NOT NULL,
  weight INTEGER NOT NULL DEFAULT 50,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_profile_facts_cat ON user_profile_facts(category, weight DESC);

-- 4. 4-6 轮粘性槽持久化
CREATE TABLE IF NOT EXISTS sticky_slots (
  slot_key TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  slot_type TEXT NOT NULL CHECK (slot_type IN ('lorebook', 'scene')),
  ref_id TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 50,
  remaining_turns INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sticky_slots_scope_type ON sticky_slots(scope, slot_type, priority DESC);

-- 5. 每日伪日记
CREATE TABLE IF NOT EXISTS diaries (
  logic_date TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  mood_tag TEXT NOT NULL,
  has_nightmare INTEGER NOT NULL DEFAULT 0,
  content_md TEXT NOT NULL,
  draft_v1_md TEXT,
  setsuna_note TEXT,
  stage TEXT NOT NULL DEFAULT 'finalized',
  append_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

-- 6. 考据独立临时会话（支持 15 分钟自动过期清理）
CREATE TABLE IF NOT EXISTS qa_turns (
  qa_id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_key TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_qa_turns_session ON qa_turns(session_key, created_at);

-- 7. 图片 MD5 识图缓存
CREATE TABLE IF NOT EXISTS image_caption_cache (
  md5 TEXT PRIMARY KEY,
  caption TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- 8. 每轮命中审计账单
CREATE TABLE IF NOT EXISTS audit_logs (
  log_id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,
  turn_id INTEGER,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (turn_id) REFERENCES rp_turns(turn_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_scope ON audit_logs(scope, created_at);

-- 9. Owner 定时提醒
CREATE TABLE IF NOT EXISTS reminders (
  reminder_id INTEGER PRIMARY KEY AUTOINCREMENT,
  trigger_at_utc TEXT NOT NULL,
  cron_expr TEXT,
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reminders_status ON reminders(status, trigger_at_utc);

-- 10. 轻量 KV 状态
CREATE TABLE IF NOT EXISTS kv_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 11. Phase 4 预留：群级记忆
CREATE TABLE IF NOT EXISTS group_memory (
  group_id TEXT PRIMARY KEY,
  summary TEXT NOT NULL,
  interaction_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

-- 12. Phase 4 预留：群成员记忆
CREATE TABLE IF NOT EXISTS group_member_memory (
  group_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  nickname TEXT NOT NULL,
  profile_text TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (group_id, user_id),
  FOREIGN KEY (group_id) REFERENCES group_memory(group_id) ON DELETE CASCADE
);

-- 13. v1.0.3 全链路提示词透视滚动追踪表（自动限容保留最近 150 条）
CREATE TABLE IF NOT EXISTS llm_prompt_traces (
  trace_id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  channel TEXT NOT NULL,
  task_type TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  system_prompt TEXT NOT NULL DEFAULT '',
  user_prompt TEXT NOT NULL DEFAULT '',
  response_text TEXT NOT NULL DEFAULT '',
  duration_ms INTEGER NOT NULL DEFAULT 0,
  ok INTEGER NOT NULL DEFAULT 1,
  error_text TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_llm_prompt_traces_ch_id ON llm_prompt_traces(channel, trace_id DESC);
-- 14. 雪菜相处默契自进化层（100% 仅限 owner_private，严禁群聊读取）
CREATE TABLE IF NOT EXISTS persona_evolution_notes (
  note_id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL,
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  pinned INTEGER NOT NULL DEFAULT 0,
  confidence INTEGER NOT NULL DEFAULT 70,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_persona_evolution_status ON persona_evolution_notes(status, pinned DESC, updated_at DESC);
`;

export const EXPECTED_STATE_TABLES = [
  "rp_turns",
  "rp_memory_cards",
  "user_profile_facts",
  "sticky_slots",
  "diaries",
  "qa_turns",
  "image_caption_cache",
  "audit_logs",
  "reminders",
  "kv_state",
  "group_memory",
  "group_member_memory",
  "llm_prompt_traces",
  "persona_evolution_notes",
] as const;

export class StateDb {
  public readonly dbPath: string;
  private readonly db: DatabaseSync;
  private closed = false;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    if (dbPath !== ":memory:") {
      const dir = path.dirname(dbPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec(STATE_DB_SCHEMA_SQL);
    this.ensureSchemaMigrations();
  }

  private ensureSchemaMigrations(): void {
    const cols = this.db.prepare(`PRAGMA table_info(diaries)`).all() as Array<{ name: string }>;
    const existing = new Set(cols.map((c) => c.name));
    if (!existing.has("draft_v1_md")) {
      this.db.exec(`ALTER TABLE diaries ADD COLUMN draft_v1_md TEXT`);
    }
    if (!existing.has("setsuna_note")) {
      this.db.exec(`ALTER TABLE diaries ADD COLUMN setsuna_note TEXT`);
    }
    if (!existing.has("stage")) {
      this.db.exec(`ALTER TABLE diaries ADD COLUMN stage TEXT NOT NULL DEFAULT 'finalized'`);
    }

    const turnCols = this.db.prepare(`PRAGMA table_info(rp_turns)`).all() as Array<{ name: string }>;
    const existingTurnCols = new Set(turnCols.map((c) => c.name));
    if (!existingTurnCols.has("media_url")) {
      this.db.exec(`ALTER TABLE rp_turns ADD COLUMN media_url TEXT`);
    }
  }

  public get raw(): DatabaseSync {
    return this.db;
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

  public listTables(): string[] {
    const rows = this.db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as Array<{ name: string }>;
    return rows.map((r) => r.name);
  }

  public getPragma(name: "journal_mode" | "foreign_keys"): unknown {
    const row = this.db.prepare(`PRAGMA ${name}`).get() as Record<string, unknown> | undefined;
    return row ? Object.values(row)[0] : undefined;
  }

  // --- rp_turns ---
  public insertRpTurn(input: RpTurnInput): number {
    const createdAt = input.created_at ?? new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO rp_turns (scope, logic_date, role, content, has_media, media_url, is_archived, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.scope,
        input.logic_date,
        input.role,
        input.content,
        input.has_media ? 1 : 0,
        input.media_url ?? null,
        input.is_archived ? 1 : 0,
        createdAt,
      );
    return Number(res.lastInsertRowid);
  }

  public getRecentRpTurns(scope: string, limit = 10): RpTurnRow[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM rp_turns WHERE scope = ? ORDER BY turn_id DESC LIMIT ?`,
      )
      .all(scope, limit) as unknown as RpTurnRow[];
    return rows.reverse();
  }

  public getRpTurnsHistory(
    scope: string,
    opts?: { limit?: number; beforeId?: number },
  ): { items: RpTurnRow[]; has_more: boolean } {
    const limit = Math.max(1, Math.min(200, Math.round(opts?.limit ?? 40)));
    const fetchLimit = limit + 1;
    let rows: RpTurnRow[];
    if (opts?.beforeId !== undefined && Number.isInteger(opts.beforeId) && opts.beforeId > 0) {
      rows = this.db
        .prepare(
          `SELECT * FROM rp_turns WHERE scope = ? AND turn_id < ? ORDER BY turn_id DESC LIMIT ?`,
        )
        .all(scope, opts.beforeId, fetchLimit) as unknown as RpTurnRow[];
    } else {
      rows = this.db
        .prepare(
          `SELECT * FROM rp_turns WHERE scope = ? ORDER BY turn_id DESC LIMIT ?`,
        )
        .all(scope, fetchLimit) as unknown as RpTurnRow[];
    }
    const has_more = rows.length > limit;
    const sliced = has_more ? rows.slice(0, limit) : rows;
    sliced.reverse();
    return { items: sliced, has_more };
  }

  public getUnarchivedRpTurns(scope: string): RpTurnRow[] {
    return this.db
      .prepare(
        `SELECT * FROM rp_turns WHERE scope = ? AND is_archived = 0 ORDER BY turn_id ASC`,
      )
      .all(scope) as unknown as RpTurnRow[];
  }

  public markRpTurnsArchived(turnIds: number[]): number {
    if (turnIds.length === 0) return 0;
    const ph = turnIds.map(() => "?").join(", ");
    const res = this.db
      .prepare(`UPDATE rp_turns SET is_archived = 1 WHERE turn_id IN (${ph})`)
      .run(...turnIds);
    return Number(res.changes);
  }

  public getRpTurnsByLogicDate(scope: string, logicDate: string): RpTurnRow[] {
    return this.db
      .prepare(
        `SELECT * FROM rp_turns WHERE scope = ? AND logic_date = ? ORDER BY turn_id ASC`,
      )
      .all(scope, logicDate) as unknown as RpTurnRow[];
  }

  public countUserTurnsByLogicDate(
    scope: string,
    logicDate: string,
    afterIso?: string,
  ): number {
    if (afterIso) {
      const row = this.db
        .prepare(
          `SELECT COUNT(*) AS n FROM rp_turns
           WHERE scope = ? AND logic_date = ? AND role = 'user' AND created_at > ?`,
        )
        .get(scope, logicDate, afterIso) as { n: number };
      return Number(row.n);
    }
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM rp_turns
         WHERE scope = ? AND logic_date = ? AND role = 'user'`,
      )
      .get(scope, logicDate) as { n: number };
    return Number(row.n);
  }

  // --- rp_memory_cards ---
  public insertMemoryCard(input: {
    logic_date: string;
    summary: string;
    tags?: string[];
    importance?: number;
    created_at?: string;
  }): number {
    const res = this.db
      .prepare(
        `INSERT INTO rp_memory_cards (logic_date, summary, tags_json, importance, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        input.logic_date,
        input.summary,
        JSON.stringify(input.tags ?? []),
        input.importance ?? 50,
        input.created_at ?? new Date().toISOString(),
      );
    return Number(res.lastInsertRowid);
  }

  public getRecentMemoryCards(limit = 10): MemoryCardRow[] {
    return this.db
      .prepare(
        `SELECT * FROM rp_memory_cards ORDER BY logic_date DESC, importance DESC, card_id DESC LIMIT ?`,
      )
      .all(limit) as unknown as MemoryCardRow[];
  }

  public getMemoryCardsByLogicDate(logicDate: string): MemoryCardRow[] {
    return this.db
      .prepare(
        `SELECT * FROM rp_memory_cards WHERE logic_date = ? ORDER BY importance DESC, card_id DESC`,
      )
      .all(logicDate) as unknown as MemoryCardRow[];
  }

  /**
   * 跨月/跨年按话题检索历史事件卡（纯 SQLite LIKE + 内存相关性打分）。
   */
  public searchMemoryCards(
    keywords: string[],
    opts?: { excludeIds?: number[]; limit?: number },
  ): MemoryCardRow[] {
    const cleaned = cleanRecallKeywords(keywords);
    if (cleaned.length === 0) return [];
    const limit = Math.max(1, Math.min(20, opts?.limit ?? 3));
    const excludeIds = (opts?.excludeIds ?? []).filter((n) => Number.isInteger(n));

    const likeClauses = cleaned.map(() => `(summary LIKE ? OR tags_json LIKE ?)`).join(" OR ");
    const params: Array<string | number> = [];
    for (const kw of cleaned) {
      const pat = `%${kw}%`;
      params.push(pat, pat);
    }
    let sql = `SELECT * FROM rp_memory_cards WHERE (${likeClauses})`;
    if (excludeIds.length > 0) {
      sql += ` AND card_id NOT IN (${excludeIds.map(() => "?").join(",")})`;
      params.push(...excludeIds);
    }
    sql += ` ORDER BY logic_date DESC, importance DESC LIMIT 80`;

    const candidates = this.db.prepare(sql).all(...params) as unknown as MemoryCardRow[];
    const scored = candidates.map((row) => {
      const sumLower = row.summary.toLowerCase();
      const tagsLower = row.tags_json.toLowerCase();
      let kwHits = 0;
      let tagHits = 0;
      for (const kw of cleaned) {
        const k = kw.toLowerCase();
        const inTag = tagsLower.includes(k);
        const inSum = sumLower.includes(k);
        if (inSum || inTag) kwHits += 1;
        if (inTag) tagHits += 1;
      }
      const score = kwHits * 35 + tagHits * 15 + row.importance * 0.25;
      return { row, score };
    });

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.row.logic_date !== a.row.logic_date) {
        return b.row.logic_date.localeCompare(a.row.logic_date);
      }
      return b.row.card_id - a.row.card_id;
    });
    return scored.slice(0, limit).map((s) => s.row);
  }

  // --- user_profile_facts ---
  public upsertProfileFact(input: {
    category: string;
    fact_text: string;
    weight?: number;
    updated_at?: string;
  }): number {
    const existing = this.db
      .prepare(`SELECT fact_id FROM user_profile_facts WHERE category = ? AND fact_text = ?`)
      .get(input.category, input.fact_text) as { fact_id: number } | undefined;
    const nowIso = input.updated_at ?? new Date().toISOString();
    if (existing) {
      this.db
        .prepare(`UPDATE user_profile_facts SET weight = ?, updated_at = ? WHERE fact_id = ?`)
        .run(input.weight ?? 50, nowIso, existing.fact_id);
      return existing.fact_id;
    }
    const res = this.db
      .prepare(
        `INSERT INTO user_profile_facts (category, fact_text, weight, updated_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(input.category, input.fact_text, input.weight ?? 50, nowIso);
    return Number(res.lastInsertRowid);
  }

  public listProfileFacts(limit = 20): ProfileFactRow[] {
    return this.db
      .prepare(`SELECT * FROM user_profile_facts ORDER BY weight DESC, updated_at DESC LIMIT ?`)
      .all(limit) as unknown as ProfileFactRow[];
  }

  public updateProfileFact(
    factId: number,
    patch: { category?: string; fact_text?: string; weight?: number },
  ): boolean {
    const existing = this.db
      .prepare(`SELECT * FROM user_profile_facts WHERE fact_id = ?`)
      .get(factId) as unknown as ProfileFactRow | undefined;
    if (!existing) return false;
    const res = this.db
      .prepare(
        `UPDATE user_profile_facts SET category = ?, fact_text = ?, weight = ?, updated_at = ? WHERE fact_id = ?`,
      )
      .run(
        patch.category ?? existing.category,
        patch.fact_text ?? existing.fact_text,
        patch.weight ?? existing.weight,
        new Date().toISOString(),
        factId,
      );
    return Number(res.changes) > 0;
  }

  public deleteProfileFact(factId: number): boolean {
    const res = this.db
      .prepare(`DELETE FROM user_profile_facts WHERE fact_id = ?`)
      .run(factId);
    return Number(res.changes) > 0;
  }

  /**
   * 原子替换非置顶（weight < 90）的长期画像条目，绝对保留 weight >= 90 的置顶核心事实。
   */
  public replaceNonPinnedProfileFacts(
    facts: Array<{ category: string; fact_text: string; weight: number }>,
    updatedAt = new Date().toISOString(),
  ): void {
    this.db.exec("BEGIN");
    try {
      this.db.prepare(`DELETE FROM user_profile_facts WHERE weight < 90`).run();
      const insertStmt = this.db.prepare(
        `INSERT INTO user_profile_facts (category, fact_text, weight, updated_at) VALUES (?, ?, ?, ?)`,
      );
      for (const f of facts) {
        const safeWeight = Math.min(89, Math.max(1, Math.round(f.weight)));
        insertStmt.run(f.category, f.fact_text, safeWeight, updatedAt);
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  public deleteMemoryCard(cardId: number): boolean {
    const res = this.db
      .prepare(`DELETE FROM rp_memory_cards WHERE card_id = ?`)
      .run(cardId);
    return Number(res.changes) > 0;
  }

  // --- diaries ---
  public getDiary(logicDate: string): DiaryRow | undefined {
    return this.db
      .prepare(`SELECT * FROM diaries WHERE logic_date = ?`)
      .get(logicDate) as unknown as DiaryRow | undefined;
  }

  public listDiariesByMonth(month?: string): DiaryRow[] {
    if (month && /^\d{4}-\d{2}$/.test(month)) {
      return this.db
        .prepare(`SELECT * FROM diaries WHERE logic_date LIKE ? ORDER BY logic_date DESC`)
        .all(`${month}-%`) as unknown as DiaryRow[];
    }
    return this.db
      .prepare(`SELECT * FROM diaries ORDER BY logic_date DESC`)
      .all() as unknown as DiaryRow[];
  }

  /**
   * 跨月/跨年按话题检索历史日记（纯 SQLite LIKE + 内存相关性打分）。
   */
  public searchDiaries(
    keywords: string[],
    opts?: { excludeDates?: string[]; limit?: number },
  ): DiaryRow[] {
    const cleaned = cleanRecallKeywords(keywords);
    if (cleaned.length === 0) return [];
    const limit = Math.max(1, Math.min(10, opts?.limit ?? 2));
    const excludeDates = (opts?.excludeDates ?? []).filter(Boolean);

    const likeClauses = cleaned.map(() => `(title LIKE ? OR content_md LIKE ?)`).join(" OR ");
    const params: Array<string> = [];
    for (const kw of cleaned) {
      const pat = `%${kw}%`;
      params.push(pat, pat);
    }
    let sql = `SELECT * FROM diaries WHERE (${likeClauses})`;
    if (excludeDates.length > 0) {
      sql += ` AND logic_date NOT IN (${excludeDates.map(() => "?").join(",")})`;
      params.push(...excludeDates);
    }
    sql += ` ORDER BY logic_date DESC LIMIT 50`;

    const candidates = this.db.prepare(sql).all(...params) as unknown as DiaryRow[];
    const scored = candidates.map((row) => {
      const titleLower = row.title.toLowerCase();
      const bodyLower = row.content_md.toLowerCase();
      let kwHits = 0;
      let titleHits = 0;
      for (const kw of cleaned) {
        const k = kw.toLowerCase();
        const inTitle = titleLower.includes(k);
        const inBody = bodyLower.includes(k);
        if (inTitle || inBody) kwHits += 1;
        if (inTitle) titleHits += 1;
      }
      const score = kwHits * 35 + titleHits * 20;
      return { row, score };
    });

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.row.logic_date.localeCompare(a.row.logic_date);
    });
    return scored.slice(0, limit).map((s) => s.row);
  }

  public deleteDiary(logicDate: string): boolean {
    const res = this.db
      .prepare(`DELETE FROM diaries WHERE logic_date = ?`)
      .run(logicDate);
    return Number(res.changes) > 0;
  }

  public countUserTurnsSince(scope: string, sinceIso: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM rp_turns WHERE scope = ? AND role = 'user' AND created_at >= ?`,
      )
      .get(scope, sinceIso) as { cnt: number };
    return Number(row?.cnt ?? 0);
  }

  public getMemoryCardsSince(sinceIso: string, limit = 15): MemoryCardRow[] {
    return this.db
      .prepare(
        `SELECT * FROM rp_memory_cards WHERE created_at >= ? ORDER BY logic_date DESC, importance DESC, card_id DESC LIMIT ?`,
      )
      .all(sinceIso, limit) as unknown as MemoryCardRow[];
  }

  // --- persona_evolution_notes ---
  public listEvolutionNotes(status?: "active" | "pending"): PersonaEvolutionNoteRow[] {
    if (status === "active" || status === "pending") {
      return this.db
        .prepare(
          `SELECT * FROM persona_evolution_notes WHERE status = ? ORDER BY pinned DESC, confidence DESC, updated_at DESC, note_id DESC`,
        )
        .all(status) as unknown as PersonaEvolutionNoteRow[];
    }
    return this.db
      .prepare(
        `SELECT * FROM persona_evolution_notes ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END, pinned DESC, confidence DESC, updated_at DESC, note_id DESC`,
      )
      .all() as unknown as PersonaEvolutionNoteRow[];
  }

  public insertEvolutionNote(input: {
    category: string;
    content: string;
    status?: "active" | "pending";
    pinned?: boolean;
    confidence?: number;
    created_at?: string;
    updated_at?: string;
  }): number {
    const nowIso = input.updated_at ?? input.created_at ?? new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO persona_evolution_notes (category, content, status, pinned, confidence, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.category.trim() || "相处偏好",
        input.content.trim().slice(0, 45),
        input.status === "pending" ? "pending" : "active",
        input.pinned ? 1 : 0,
        Math.min(100, Math.max(1, Math.round(input.confidence ?? 70))),
        input.created_at ?? nowIso,
        nowIso,
      );
    return Number(res.lastInsertRowid);
  }

  public updateEvolutionNote(
    noteId: number,
    patch: {
      category?: string;
      content?: string;
      status?: "active" | "pending";
      pinned?: boolean;
      confidence?: number;
      updated_at?: string;
    },
  ): boolean {
    const existing = this.db
      .prepare(`SELECT * FROM persona_evolution_notes WHERE note_id = ?`)
      .get(noteId) as unknown as PersonaEvolutionNoteRow | undefined;
    if (!existing) return false;
    const nextCategory =
      patch.category !== undefined && patch.category.trim() ? patch.category.trim() : existing.category;
    const nextContent =
      patch.content !== undefined && patch.content.trim()
        ? patch.content.trim().slice(0, 45)
        : existing.content;
    const nextStatus =
      patch.status === "active" || patch.status === "pending" ? patch.status : existing.status;
    const nextPinned = patch.pinned !== undefined ? (patch.pinned ? 1 : 0) : existing.pinned;
    const nextConf =
      patch.confidence !== undefined && Number.isFinite(patch.confidence)
        ? Math.min(100, Math.max(1, Math.round(patch.confidence)))
        : existing.confidence;
    const res = this.db
      .prepare(
        `UPDATE persona_evolution_notes
         SET category = ?, content = ?, status = ?, pinned = ?, confidence = ?, updated_at = ?
         WHERE note_id = ?`,
      )
      .run(
        nextCategory,
        nextContent,
        nextStatus,
        nextPinned,
        nextConf,
        patch.updated_at ?? new Date().toISOString(),
        noteId,
      );
    return Number(res.changes) > 0;
  }

  public deleteEvolutionNote(noteId: number): boolean {
    const res = this.db
      .prepare(`DELETE FROM persona_evolution_notes WHERE note_id = ?`)
      .run(noteId);
    return Number(res.changes) > 0;
  }

  /**
   * 事务安全应用每周复盘结果：
   * - 绝对保护所有 pinned = 1 的条目不被自动删除或修改；
   * - auto 模式：保留全部 pinned=1 条目，原子替换非置顶 active 条目，确保 active 总数 <= maxActive (默认 6)；
   * - review 模式：保留全部现有 active 与 pinned 条目，仅将不重复的新候选写入 pending 待用户审批。
   */
  public applyEvolutionUpdates(params: {
    mode: "auto" | "review";
    notes: Array<{ category: string; content: string; confidence?: number }>;
    nowIso: string;
    maxActive?: number;
  }): { added: number; updated: number } {
    const maxActive = Math.min(15, Math.max(1, params.maxActive ?? 15));
    let added = 0;
    let updated = 0;

    // 按置信度降序排列，超上限时仅淘汰未置顶且置信度最低的条目
    const sortedNotes = [...params.notes].sort((a, b) => (b.confidence ?? 75) - (a.confidence ?? 75));

    this.db.exec("BEGIN");
    try {
      const existingAll = this.listEvolutionNotes();
      const pinnedActive = existingAll.filter((r) => r.status === "active" && r.pinned === 1);
      const pinnedTexts = new Set(pinnedActive.map((r) => r.content.trim().toLowerCase()));

      if (params.mode === "auto") {
        const oldNonPinnedActive = existingAll.filter((r) => r.status === "active" && r.pinned === 0);
        const oldNonPinnedTexts = new Set(oldNonPinnedActive.map((r) => r.content.trim().toLowerCase()));
        this.db.prepare(`DELETE FROM persona_evolution_notes WHERE status = 'active' AND pinned = 0`).run();

        const slotsLeft = Math.max(0, maxActive - pinnedActive.length);
        const seen = new Set<string>(pinnedTexts);
        const insertStmt = this.db.prepare(
          `INSERT INTO persona_evolution_notes (category, content, status, pinned, confidence, created_at, updated_at)
           VALUES (?, ?, 'active', 0, ?, ?, ?)`,
        );

        let inserted = 0;
        for (const item of sortedNotes) {
          if (inserted >= slotsLeft) break;
          const content = item.content.trim().slice(0, 45);
          if (!content) continue;
          const norm = content.toLowerCase();
          if (seen.has(norm)) continue;
          seen.add(norm);
          const conf = Math.min(95, Math.max(40, Math.round(item.confidence ?? 75)));
          insertStmt.run(item.category, content, conf, params.nowIso, params.nowIso);
          inserted += 1;
          if (oldNonPinnedTexts.has(norm)) updated += 1;
          else added += 1;
        }
      } else {
        // review 模式：不动任何 active 与 pinned，仅追加新的 pending 候选
        const existingTexts = new Set(existingAll.map((r) => r.content.trim().toLowerCase()));
        const insertStmt = this.db.prepare(
          `INSERT INTO persona_evolution_notes (category, content, status, pinned, confidence, created_at, updated_at)
           VALUES (?, ?, 'pending', 0, ?, ?, ?)`,
        );
        for (const item of sortedNotes.slice(0, maxActive)) {
          const content = item.content.trim().slice(0, 45);
          if (!content) continue;
          const norm = content.toLowerCase();
          if (existingTexts.has(norm)) continue;
          existingTexts.add(norm);
          const conf = Math.min(95, Math.max(40, Math.round(item.confidence ?? 70)));
          insertStmt.run(item.category, content, conf, params.nowIso, params.nowIso);
          added += 1;
        }
      }

      this.db.exec("COMMIT");
      return { added, updated };
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  public upsertDiary(diary: {
    logic_date: string;
    title: string;
    mood_tag: string;
    has_nightmare: boolean;
    content_md: string;
    draft_v1_md?: string | null;
    setsuna_note?: string | null;
    stage?: DiaryStage;
    append_count: number;
    updated_at?: string;
  }): void {
    const existing =
      diary.draft_v1_md === undefined ||
      diary.setsuna_note === undefined ||
      diary.stage === undefined
        ? this.getDiary(diary.logic_date)
        : undefined;
    const draftV1 =
      diary.draft_v1_md !== undefined ? diary.draft_v1_md : (existing?.draft_v1_md ?? null);
    const setsunaNote =
      diary.setsuna_note !== undefined ? diary.setsuna_note : (existing?.setsuna_note ?? null);
    const stage: DiaryStage = diary.stage ?? existing?.stage ?? "finalized";

    this.db
      .prepare(
        `INSERT INTO diaries (
           logic_date, title, mood_tag, has_nightmare, content_md,
           draft_v1_md, setsuna_note, stage, append_count, updated_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(logic_date) DO UPDATE SET
           title = excluded.title,
           mood_tag = excluded.mood_tag,
           has_nightmare = excluded.has_nightmare,
           content_md = excluded.content_md,
           draft_v1_md = excluded.draft_v1_md,
           setsuna_note = excluded.setsuna_note,
           stage = excluded.stage,
           append_count = excluded.append_count,
           updated_at = excluded.updated_at`,
      )
      .run(
        diary.logic_date,
        diary.title,
        diary.mood_tag,
        diary.has_nightmare ? 1 : 0,
        diary.content_md,
        draftV1,
        setsunaNote,
        stage,
        diary.append_count,
        diary.updated_at ?? new Date().toISOString(),
      );
  }

  // --- qa_turns ---
  public insertQaTurn(
    sessionKey: string,
    role: string,
    content: string,
    createdAt = new Date().toISOString(),
  ): number {
    const res = this.db
      .prepare(
        `INSERT INTO qa_turns (session_key, role, content, created_at) VALUES (?, ?, ?, ?)`,
      )
      .run(sessionKey, role, content, createdAt);
    return Number(res.lastInsertRowid);
  }

  public getQaTurns(sessionKey: string, limit = 20): QaTurnRow[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM qa_turns WHERE session_key = ? ORDER BY qa_id DESC LIMIT ?`,
      )
      .all(sessionKey, limit) as unknown as QaTurnRow[];
    return rows.reverse();
  }

  /**
   * 清理早于 (nowMs - ttlMs) 的临时考据会话记录（默认 15 分钟）。
   */
  public pruneExpiredQaTurns(nowMs = Date.now(), ttlMs = 15 * 60 * 1000): number {
    const cutoffIso = new Date(nowMs - ttlMs).toISOString();
    const res = this.db
      .prepare(`DELETE FROM qa_turns WHERE created_at < ?`)
      .run(cutoffIso);
    return Number(res.changes);
  }

  public clearQaSession(sessionKey: string): number {
    const res = this.db
      .prepare(`DELETE FROM qa_turns WHERE session_key = ?`)
      .run(sessionKey);
    return Number(res.changes);
  }

  // --- image_caption_cache ---
  public getImageCaption(md5: string): ImageCaptionRow | undefined {
    const row = this.db
      .prepare(`SELECT md5, caption, created_at FROM image_caption_cache WHERE md5 = ?`)
      .get(md5) as unknown as ImageCaptionRow | undefined;
    return row;
  }

  public setImageCaption(
    md5: string,
    caption: string,
    createdAt = new Date().toISOString(),
  ): void {
    this.db
      .prepare(
        `INSERT INTO image_caption_cache (md5, caption, created_at)
         VALUES (?, ?, ?)
         ON CONFLICT(md5) DO UPDATE SET caption = excluded.caption, created_at = excluded.created_at`,
      )
      .run(md5, caption, createdAt);
  }

  // --- sticky_slots ---
  public listStickySlots(scope: string, slotType?: StickySlotType): StickySlotRecord[] {
    if (slotType) {
      return this.db
        .prepare(
          `SELECT * FROM sticky_slots
           WHERE scope = ? AND slot_type = ?
           ORDER BY priority DESC, remaining_turns DESC, updated_at DESC`,
        )
        .all(scope, slotType) as unknown as StickySlotRecord[];
    }
    return this.db
      .prepare(
        `SELECT * FROM sticky_slots
         WHERE scope = ?
         ORDER BY slot_type ASC, priority DESC, remaining_turns DESC, updated_at DESC`,
      )
      .all(scope) as unknown as StickySlotRecord[];
  }

  public upsertStickySlot(slot: StickySlotRecord): void {
    this.db
      .prepare(
        `INSERT INTO sticky_slots
           (slot_key, scope, slot_type, ref_id, title, content, priority, remaining_turns, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(slot_key) DO UPDATE SET
           scope = excluded.scope,
           slot_type = excluded.slot_type,
           ref_id = excluded.ref_id,
           title = excluded.title,
           content = excluded.content,
           priority = excluded.priority,
           remaining_turns = excluded.remaining_turns,
           updated_at = excluded.updated_at`,
      )
      .run(
        slot.slot_key,
        slot.scope,
        slot.slot_type,
        slot.ref_id,
        slot.title,
        slot.content,
        slot.priority,
        slot.remaining_turns,
        slot.updated_at,
      );
  }

  public deleteStickySlot(slotKey: string): void {
    this.db.prepare(`DELETE FROM sticky_slots WHERE slot_key = ?`).run(slotKey);
  }

  public clearStickySlots(scope: string): number {
    const res = this.db.prepare(`DELETE FROM sticky_slots WHERE scope = ?`).run(scope);
    return Number(res.changes);
  }

  public decrementStickySlots(scope: string): number {
    this.db
      .prepare(`UPDATE sticky_slots SET remaining_turns = remaining_turns - 1 WHERE scope = ?`)
      .run(scope);
    const del = this.db
      .prepare(`DELETE FROM sticky_slots WHERE scope = ? AND remaining_turns <= 0`)
      .run(scope);
    return Number(del.changes);
  }

  // --- kv_state ---
  public getKv(key: string): string | undefined {
    const row = this.db
      .prepare(`SELECT value FROM kv_state WHERE key = ?`)
      .get(key) as { value: string } | undefined;
    return row?.value;
  }

  public setKv(key: string, value: string, updatedAt = new Date().toISOString()): void {
    this.db
      .prepare(
        `INSERT INTO kv_state (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, value, updatedAt);
  }

  public deleteKv(key: string): void {
    this.db.prepare(`DELETE FROM kv_state WHERE key = ?`).run(key);
  }

  // --- audit_logs ---
  public insertAuditLog(input: AuditLogInput): number {
    const createdAt = input.created_at ?? new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO audit_logs (scope, turn_id, payload_json, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(input.scope, input.turn_id ?? null, JSON.stringify(input.payload), createdAt);
    return Number(res.lastInsertRowid);
  }

  public listAuditLogs(limit = 50): AuditLogRow[] {
    return this.db
      .prepare(`SELECT * FROM audit_logs ORDER BY log_id DESC LIMIT ?`)
      .all(limit) as unknown as AuditLogRow[];
  }

  public pruneOldAuditLogs(nowMs = Date.now(), retentionDays = 30): number {
    const cutoffIso = new Date(nowMs - retentionDays * 24 * 60 * 60 * 1000).toISOString();
    const res = this.db.prepare(`DELETE FROM audit_logs WHERE created_at < ?`).run(cutoffIso);
    return Number(res.changes);
  }

  // --- reminders ---
  public insertReminder(input: ReminderInput): number {
    const createdAt = input.created_at ?? new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO reminders (trigger_at_utc, cron_expr, content, status, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        input.trigger_at_utc,
        input.cron_expr ?? null,
        input.content,
        input.status ?? "pending",
        createdAt,
      );
    return Number(res.lastInsertRowid);
  }

  public listReminders(status?: string): ReminderRow[] {
    if (status) {
      return this.db
        .prepare(`SELECT * FROM reminders WHERE status = ? ORDER BY trigger_at_utc ASC`)
        .all(status) as unknown as ReminderRow[];
    }
    return this.db
      .prepare(`SELECT * FROM reminders ORDER BY trigger_at_utc ASC`)
      .all() as unknown as ReminderRow[];
  }

  public getDueReminders(nowIso: string): ReminderRow[] {
    return this.db
      .prepare(
        `SELECT * FROM reminders WHERE status = 'pending' AND trigger_at_utc <= ? ORDER BY trigger_at_utc ASC`,
      )
      .all(nowIso) as unknown as ReminderRow[];
  }

  public updateReminderStatus(
    reminderId: number,
    status: string,
    nextTriggerAtUtc?: string,
  ): void {
    if (nextTriggerAtUtc) {
      this.db
        .prepare(`UPDATE reminders SET status = ?, trigger_at_utc = ? WHERE reminder_id = ?`)
        .run(status, nextTriggerAtUtc, reminderId);
    } else {
      this.db
        .prepare(`UPDATE reminders SET status = ? WHERE reminder_id = ?`)
        .run(status, reminderId);
    }
  }

  // --- Phase 4: group_memory & group_member_memory ---
  public getGroupMemory(groupId: string): GroupMemoryRow | undefined {
    return this.db
      .prepare(`SELECT * FROM group_memory WHERE group_id = ?`)
      .get(groupId) as unknown as GroupMemoryRow | undefined;
  }

  public upsertGroupMemory(input: {
    group_id: string;
    summary: string;
    interaction_count: number;
    updated_at?: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO group_memory (group_id, summary, interaction_count, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(group_id) DO UPDATE SET
           summary = excluded.summary,
           interaction_count = excluded.interaction_count,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.group_id,
        input.summary,
        input.interaction_count,
        input.updated_at ?? new Date().toISOString(),
      );
  }

  public getGroupMemberMemory(
    groupId: string,
    userId: string,
  ): GroupMemberMemoryRow | undefined {
    return this.db
      .prepare(`SELECT * FROM group_member_memory WHERE group_id = ? AND user_id = ?`)
      .get(groupId, userId) as unknown as GroupMemberMemoryRow | undefined;
  }

  public upsertGroupMemberMemory(input: {
    group_id: string;
    user_id: string;
    nickname: string;
    profile_text: string;
    updated_at?: string;
  }): void {
    const nowIso = input.updated_at ?? new Date().toISOString();
    // 确保父表 group_memory 存在以满足外键约束
    if (!this.getGroupMemory(input.group_id)) {
      this.upsertGroupMemory({
        group_id: input.group_id,
        summary: "",
        interaction_count: 0,
        updated_at: nowIso,
      });
    }
    this.db
      .prepare(
        `INSERT INTO group_member_memory (group_id, user_id, nickname, profile_text, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(group_id, user_id) DO UPDATE SET
           nickname = excluded.nickname,
           profile_text = excluded.profile_text,
           updated_at = excluded.updated_at`,
      )
      .run(input.group_id, input.user_id, input.nickname, input.profile_text, nowIso);
  }

  // --- v1.0.3: llm_prompt_traces 滚动追踪（仅保留最近 maxRows 条，严禁撑爆 SQLite） ---
  public insertPromptTrace(input: PromptTraceInput, maxRows = 150): number {
    const MAX_FIELD_CHARS = 40_000;
    const cap = Math.max(10, Math.min(500, Math.round(maxRows)));
    const createdAt = input.created_at ?? new Date().toISOString();
    const systemPrompt = String(input.system_prompt ?? "").slice(0, MAX_FIELD_CHARS);
    const userPrompt = String(input.user_prompt ?? "").slice(0, MAX_FIELD_CHARS);
    const responseText = String(input.response_text ?? "").slice(0, MAX_FIELD_CHARS);
    const errorText = String(input.error_text ?? "").slice(0, 2000);
    const durationMs = Math.max(0, Math.round(Number(input.duration_ms ?? 0) || 0));
    const okInt = input.ok === false ? 0 : 1;

    const res = this.db
      .prepare(
        `INSERT INTO llm_prompt_traces
           (created_at, channel, task_type, scope, model, system_prompt, user_prompt, response_text, duration_ms, ok, error_text)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        createdAt,
        input.channel,
        String(input.task_type || "unknown").slice(0, 64),
        String(input.scope ?? "").slice(0, 64),
        String(input.model ?? "").slice(0, 120),
        systemPrompt,
        userPrompt,
        responseText,
        durationMs,
        okInt,
        errorText,
      );

    this.db
      .prepare(
        `DELETE FROM llm_prompt_traces
         WHERE trace_id NOT IN (
           SELECT trace_id FROM llm_prompt_traces ORDER BY trace_id DESC LIMIT ?
         )`,
      )
      .run(cap);

    return Number(res.lastInsertRowid);
  }

  public listPromptTraces(opts: {
    channel?: string;
    limit?: number;
    beforeId?: number;
  } = {}): { items: PromptTraceSummaryRow[]; has_more: boolean } {
    const limit = Math.min(100, Math.max(1, Math.round(opts.limit ?? 40)));
    const channel =
      opts.channel === "primary" || opts.channel === "router" || opts.channel === "vision"
        ? opts.channel
        : null;
    const beforeId =
      typeof opts.beforeId === "number" && Number.isFinite(opts.beforeId) && opts.beforeId > 0
        ? Math.round(opts.beforeId)
        : null;

    const whereParts: string[] = [];
    const params: Array<string | number> = [];
    if (channel) {
      whereParts.push("channel = ?");
      params.push(channel);
    }
    if (beforeId !== null) {
      whereParts.push("trace_id < ?");
      params.push(beforeId);
    }
    const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(" AND ")}` : "";
    params.push(limit + 1);

    const rows = this.db
      .prepare(
        `SELECT
           trace_id,
           created_at,
           channel,
           task_type,
           scope,
           model,
           LENGTH(system_prompt) AS system_chars,
           LENGTH(user_prompt) AS user_chars,
           LENGTH(response_text) AS response_chars,
           SUBSTR(CASE WHEN LENGTH(TRIM(user_prompt)) > 0 THEN user_prompt ELSE system_prompt END, 1, 260) AS raw_preview,
           duration_ms,
           ok,
           error_text
         FROM llm_prompt_traces
         ${whereSql}
         ORDER BY trace_id DESC
         LIMIT ?`,
      )
      .all(...params) as unknown as Array<
        Omit<PromptTraceSummaryRow, "prompt_preview"> & { raw_preview: string }
      >;

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const items: PromptTraceSummaryRow[] = sliced.map((r) => {
      const compact = String(r.raw_preview ?? "").replace(/\s+/g, " ").trim();
      const preview = compact.length > 180 ? `${compact.slice(0, 180)}…` : compact;
      return {
        trace_id: r.trace_id,
        created_at: r.created_at,
        channel: r.channel,
        task_type: r.task_type,
        scope: r.scope,
        model: r.model,
        system_chars: Number(r.system_chars ?? 0),
        user_chars: Number(r.user_chars ?? 0),
        response_chars: Number(r.response_chars ?? 0),
        prompt_preview: preview,
        duration_ms: Number(r.duration_ms ?? 0),
        ok: Number(r.ok ?? 1),
        error_text: r.error_text ?? "",
      };
    });
    return { items, has_more: hasMore };
  }

  public getPromptTraceById(traceId: number): PromptTraceDetailRow | undefined {
    return this.db
      .prepare(`SELECT * FROM llm_prompt_traces WHERE trace_id = ?`)
      .get(traceId) as unknown as PromptTraceDetailRow | undefined;
  }
}
