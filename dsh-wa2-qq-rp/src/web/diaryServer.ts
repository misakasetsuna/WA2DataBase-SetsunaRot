import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { URL } from "node:url";
import type { StateDb } from "../db/stateDb.js";
import {
  extractPureDiaryDraft,
  extractSetsunaNote,
  type DiaryService,
} from "../diary/diaryService.js";
import type { AgyClient } from "../llm/agyClient.js";
import {
  MAX_ACTIVE_EVOLUTION_NOTES,
  VALID_EVOLUTION_CATEGORIES,
  type PersonaEvolutionService,
} from "../memory/personaEvolutionService.js";
import {
  parseStickerTagsFromFilename,
  type StickerEngine,
} from "../output/stickerEngine.js";
import type { StickySlotManager } from "../pipeline/stickyAndNightmare.js";
import type {
  CustomApiTestInput,
  CustomApiTestResult,
  DirectOwnerChatInput,
  DirectOwnerChatResult,
  PromptTemplateItem,
} from "../runtime.js";
import { BANGUMI_USER_AGENT, type BangumiService } from "../tools/bangumiService.js";
import type { ReminderService } from "../tools/reminderService.js";
import { timingSafeTokenEqual } from "../transport/oneBotWsTransport.js";
import type { MessageTransport } from "../types.js";
import { formatBeijingTimestamp } from "../utils/time.js";
import { renderDiaryHtmlPage } from "./ui.js";
import { buildZipBuffer } from "./zipBuilder.js";

const ALLOWED_STICKER_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);
const STICKER_MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};
const MAX_STICKER_BYTES = 5 * 1024 * 1024;
const MAX_CHAT_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_SYNC_FILE_BYTES = 30 * 1024 * 1024;
const FIXED_BACKUP_SCRIPT_PATH = "/opt/wa2-bot/plugin/deploy/backup_wa2_state.sh";
const SYNC_REL_PATH_RE =
  /^\d{4}\/\d{2}\/(?:\d{4}-\d{2}-\d{2}\.md|assets\/\d{4}-\d{2}-\d{2}\/[A-Za-z0-9._\-\u4e00-\u9fa5]+)$/;
const SYNC_MIME_BY_EXT: Record<string, string> = {
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".pdf": "application/pdf",
};

export interface DiaryWebServerOptions {
  host: string;
  port: number;
  tlsCertPath?: string;
  tlsKeyPath?: string;
  authToken: string;
  loginPassword: string;
  backupLatestPath: string;
  maxFailedAttempts?: number; // 默认 5 次
  lockoutMs?: number;         // 默认 15 分钟
  stateDb: StateDb;
  transport: MessageTransport;
  agyClient: AgyClient;
  stickyManager: StickySlotManager;
  stickerEngine?: StickerEngine;
  stickersDir?: string;
  reminderService?: ReminderService;
  diaryService?: DiaryService;
  diaryDir?: string;
  personaEvolutionService?: PersonaEvolutionService;
  bangumiService?: BangumiService;
  syncRelayDir?: string;
  chatMediaDir?: string;
  bgmCoverCacheDir?: string;
  bgmCoverFetchImpl?: typeof fetch;
  handleDirectOwnerChat?: (input: DirectOwnerChatInput) => Promise<DirectOwnerChatResult>;
  testCustomApi?: (input: CustomApiTestInput) => Promise<CustomApiTestResult>;
  getPromptTemplates?: () => PromptTemplateItem[];
  getSafeSettings?: () => Record<string, unknown>;
  updateSafeSettings?: (patch: Record<string, unknown>) => {
    settings: Record<string, unknown>;
    ignoredKeys: string[];
  };
  getGroupDailyAgyUsage?: () => { used: number; limit: number; logicDate: string };
  compactAndResetSession?: () => Promise<{
    compressed: boolean;
    archivedCount: number;
    cardId?: number;
    sessionReset: true;
  }>;
  now?: () => number;
}

interface IpFailState {
  failures: number;
  lockedUntilMs: number;
}

const SESSION_COOKIE_NAME = "wa2_diary_sid";
const SESSION_MAX_AGE_SEC = 90 * 24 * 60 * 60; // 7776000 (90 天)
const SESSION_MAX_AGE_MS = SESSION_MAX_AGE_SEC * 1000;
const MAX_DIARY_EDIT_CHARS = 50_000;

function isValidLogicDate(dateStr: string): boolean {
  const m = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/**
 * 严格校验单段表情包文件名：禁止路径穿越（../、/、\、空字符），仅允许图片后缀。
 */
export function validateStickerFilename(rawName: string): string | null {
  const name = rawName.trim();
  if (!name || name.length > 120) return null;
  if (name.includes("/") || name.includes("\\") || name.includes("..") || name.includes("\0")) {
    return null;
  }
  if (path.basename(name) !== name) return null;
  const ext = path.extname(name).toLowerCase();
  if (!ALLOWED_STICKER_EXTS.has(ext)) return null;
  return name;
}

/**
 * 严格校验中转同步区相对路径：仅允许 YYYY/MM/YYYY-MM-DD.md 与 YYYY/MM/assets/YYYY-MM-DD/<safe_filename>，
 * 严禁 ..、绝对路径、反斜杠与空字符。
 */
export function validateSyncRelPath(rawPath: string): string | null {
  if (typeof rawPath !== "string") return null;
  const rel = rawPath.trim();
  if (!rel || rel.length > 240) return null;
  if (rel.includes("\\") || rel.includes("\0") || rel.includes("..")) return null;
  if (path.isAbsolute(rel) || rel.startsWith("/")) return null;
  if (!SYNC_REL_PATH_RE.test(rel)) return null;
  const parts = rel.split("/");
  if (parts.some((seg) => !seg || seg === "." || seg === "..")) return null;
  return rel;
}

/**
 * 严格 SSRF 白名单：仅允许 https://lain.bgm.tv/ 下的封面 URL，拒绝一切其他域名、协议、端口与凭据。
 */
export function validateBangumiCoverUrl(rawUrl: string): URL | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.hostname.toLowerCase() !== "lain.bgm.tv") return null;
  if (parsed.port && parsed.port !== "443") return null;
  if (parsed.username || parsed.password) return null;
  return parsed;
}

function resolveSafeSyncTarget(relayRoot: string, relPath: string): string | null {
  const safeRel = validateSyncRelPath(relPath);
  if (!safeRel) return null;
  const rootAbs = path.resolve(relayRoot);
  const targetAbs = path.resolve(rootAbs, ...safeRel.split("/"));
  if (!targetAbs.startsWith(rootAbs + path.sep)) return null;

  let cur = rootAbs;
  if (fs.existsSync(cur) && fs.lstatSync(cur).isSymbolicLink()) return null;
  for (const seg of safeRel.split("/")) {
    cur = path.join(cur, seg);
    if (fs.existsSync(cur) && fs.lstatSync(cur).isSymbolicLink()) {
      return null;
    }
  }
  return targetAbs;
}

/**
 * 4-Tab「雪菜总控制台」+ 标准 REST API 服务端（零第三方反向代理，同进程极轻托管）：
 * - 独立端口（默认 33181），代码层严禁绑定 443；
 * - 支持 HTTPS（加载 TLS 证书）或本地测试 HTTP；
 * - Bearer Token + 口令登录 HttpOnly/Secure/SameSite=Strict Cookie 双鉴权；
 * - 严禁任何 /api/v1/* 接口匿名访问；
 * - 同一 IP 连续 5 次认证失败锁定 15 分钟（返回 429）。
 */
export class DiaryWebServer {
  private readonly options: DiaryWebServerOptions;
  private readonly now: () => number;
  private readonly maxFailedAttempts: number;
  private readonly lockoutMs: number;
  private readonly cookieSecret: Buffer;
  private readonly ipFailures = new Map<string, IpFailState>();
  private server: http.Server | https.Server | null = null;
  private running = false;
  private tlsEnabled = false;

  constructor(options: DiaryWebServerOptions) {
    if (Number(options.port) === 443) {
      throw new Error("DiaryWebServer: binding port 443 is strictly forbidden");
    }
    this.options = options;
    this.now = options.now ?? (() => Date.now());
    this.maxFailedAttempts = options.maxFailedAttempts ?? 5;
    this.lockoutMs = options.lockoutMs ?? 15 * 60 * 1000;
    const fixedSecret = options.authToken || options.loginPassword;
    this.cookieSecret = fixedSecret
      ? crypto.createHash("sha256").update(`wa2-session-v1:${fixedSecret}`, "utf8").digest()
      : crypto.randomBytes(32);
  }

  public async start(): Promise<void> {
    if (this.running) return;
    if (Number(this.options.port) === 443) {
      throw new Error("DiaryWebServer: binding port 443 is strictly forbidden");
    }

    const listener: http.RequestListener = (req, res) => {
      void this.handleRequest(req, res);
    };

    if (this.options.tlsCertPath && this.options.tlsKeyPath) {
      const cert = fs.readFileSync(this.options.tlsCertPath);
      const key = fs.readFileSync(this.options.tlsKeyPath);
      this.server = https.createServer({ cert, key }, listener);
      this.tlsEnabled = true;
    } else {
      this.server = http.createServer(listener);
      this.tlsEnabled = false;
    }

    await new Promise<void>((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(this.options.port, this.options.host, () => resolve());
    });
    this.running = true;
  }

  public async stop(): Promise<void> {
    if (!this.running || !this.server) return;
    this.running = false;
    const srv = this.server;
    this.server = null;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }

  public getBoundPort(): number {
    const addr = this.server?.address() as AddressInfo | null | undefined;
    return addr?.port ?? this.options.port;
  }

  public isRunning(): boolean {
    return this.running;
  }

  private async handleRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    const parsedUrl = new URL(req.url ?? "/", "http://localhost");
    const pathname = parsedUrl.pathname;
    const method = (req.method ?? "GET").toUpperCase();
    const clientIp = req.socket.remoteAddress ?? "unknown";

    // 1. 静态单页控制台入口（数据全走强鉴权 API）
    if (method === "GET" && (pathname === "/" || pathname === "/index.html")) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(renderDiaryHtmlPage());
      return;
    }

    // 2. 登录接口（带 IP 防爆破限频）
    if (method === "POST" && pathname === "/api/v1/auth/login") {
      if (this.isIpLocked(clientIp)) {
        res.writeHead(429, {
          "content-type": "application/json; charset=utf-8",
          "retry-after": String(Math.ceil(this.lockoutMs / 1000)),
        });
        res.end(JSON.stringify({ error: "Too Many Requests", locked: true }));
        return;
      }

      const body = await this.readJsonBody(req, 16_384);
      const password = typeof body?.password === "string" ? body.password : "";
      const expected = this.options.loginPassword || this.options.authToken;

      if (!expected || !password || !timingSafeTokenEqual(password, expected)) {
        const lockedNow = this.recordAuthFailure(clientIp);
        const status = lockedNow ? 429 : 401;
        res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            error: lockedNow ? "Too Many Requests" : "Unauthorized",
            locked: lockedNow,
          }),
        );
        return;
      }

      this.clearAuthFailures(clientIp);
      const cookieVal = this.signSessionCookie();
      res.writeHead(200, {
        "content-type": "application/json; charset=utf-8",
        "set-cookie": `${SESSION_COOKIE_NAME}=${cookieVal}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_MAX_AGE_SEC}`,
      });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    // 3. 全部 /api/v1/* 严禁匿名访问
    if (pathname.startsWith("/api/v1/")) {
      if (this.isIpLocked(clientIp)) {
        res.writeHead(429, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "Too Many Requests", locked: true }));
        return;
      }

      if (!this.isAuthenticated(req)) {
        const hasCredAttempt =
          Boolean(req.headers.authorization) || Boolean(this.extractCookie(req, SESSION_COOKIE_NAME));
        if (hasCredAttempt) {
          this.recordAuthFailure(clientIp);
        }
        res.writeHead(401, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }

      await this.routeApi(method, pathname, parsedUrl, req, res);
      return;
    }

    res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "Not Found" }));
  }

  private async routeApi(
    method: string,
    pathname: string,
    parsedUrl: URL,
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    // ── 健康检查 ──
    if (method === "GET" && pathname === "/api/v1/health") {
      const mem = process.memoryUsage();
      const usage = await this.options.agyClient.checkAgyUsage();
      const session = this.options.agyClient.getSessionState();
      const transportStatus = this.options.transport.getStatus();
      this.sendJson(res, 200, {
        ok: true,
        tlsEnabled: this.tlsEnabled,
        transport: {
          qqOnline: null,
          qqGood: null,
          qqOfflineAlert: false,
          ...transportStatus,
        },
        agy: {
          remainingPercent: usage.remainingPercent,
          lowQuotaWarning: usage.lowQuotaWarning,
          sessionTurns: session.turns,
          maxReuseTurns: session.maxReuseTurns,
          sessionActive: Boolean(session.sessionId),
        },
        memory: {
          rssMb: Number((mem.rss / 1024 / 1024).toFixed(1)),
          heapUsedMb: Number((mem.heapUsed / 1024 / 1024).toFixed(1)),
        },
        stickySlotsCount: this.options.stickyManager.getActiveSlots("owner_private").length,
      });
      return;
    }

    // ── 备份下载 ──
    if (method === "GET" && pathname === "/api/v1/backup/latest") {
      const p = this.options.backupLatestPath;
      if (!p || !fs.existsSync(p)) {
        this.sendJson(res, 404, { error: "Latest backup archive not found" });
        return;
      }
      const stat = fs.statSync(p);
      res.writeHead(200, {
        "content-type": "application/gzip",
        "content-length": String(stat.size),
        "content-disposition": 'attachment; filename="wa2_memory_latest.tar.gz"',
      });
      fs.createReadStream(p).pipe(res);
      return;
    }

    // ── 日记列表 / 详情 / 导出 ──
    if (method === "GET" && pathname === "/api/v1/diaries/export") {
      const format = (parsedUrl.searchParams.get("format") ?? "zip").toLowerCase();
      const date = parsedUrl.searchParams.get("date");
      if (format === "md" && date) {
        const diary = this.options.stateDb.getDiary(date);
        if (!diary) {
          this.sendJson(res, 404, { error: "Diary not found" });
          return;
        }
        res.writeHead(200, {
          "content-type": "text/markdown; charset=utf-8",
          "content-disposition": `attachment; filename="${diary.logic_date}.md"`,
        });
        res.end(diary.content_md);
        return;
      }
      const diaries = this.options.stateDb.listDiariesByMonth();
      const zipBuf = buildZipBuffer(
        diaries.map((d) => ({ name: `${d.logic_date}.md`, content: d.content_md })),
      );
      res.writeHead(200, {
        "content-type": "application/zip",
        "content-length": String(zipBuf.length),
        "content-disposition": 'attachment; filename="setsuna_diaries.zip"',
      });
      res.end(zipBuf);
      return;
    }

    if (method === "GET" && pathname === "/api/v1/diaries") {
      const month = parsedUrl.searchParams.get("month") ?? undefined;
      const rows = this.options.stateDb.listDiariesByMonth(month);
      this.sendJson(res, 200, {
        month: month ?? null,
        items: rows.map((d) => {
          const noteText = (d.setsuna_note ?? "").trim() || extractSetsunaNote(d.content_md);
          return {
            logic_date: d.logic_date,
            title: d.title,
            mood_tag: d.mood_tag,
            has_nightmare: d.has_nightmare === 1,
            stage: d.stage || "finalized",
            has_setsuna_note: noteText.length > 0,
            append_count: d.append_count,
            updated_at: d.updated_at,
            preview: d.content_md.replace(/^#[^\n]*\n+/, "").replace(/\s+/g, " ").trim().slice(0, 90),
          };
        }),
      });
      return;
    }

    const diaryGenerateNoteMatch = pathname.match(/^\/api\/v1\/diaries\/([^/]+)\/generate-note$/);
    if (method === "POST" && diaryGenerateNoteMatch) {
      const logicDate = decodeURIComponent(diaryGenerateNoteMatch[1]);
      if (!isValidLogicDate(logicDate)) {
        this.sendJson(res, 400, { error: "Invalid logic_date format (expected YYYY-MM-DD)" });
        return;
      }
      if (!this.options.diaryService) {
        this.sendJson(res, 501, { error: "DiaryService not configured" });
        return;
      }
      const body = await this.readJsonBody(req, 256 * 1024);
      const userText =
        body && typeof body.user_text === "string" ? body.user_text : undefined;
      if (userText !== undefined && userText.length > MAX_DIARY_EDIT_CHARS) {
        this.sendJson(res, 400, {
          error: `user_text exceeds max length (${MAX_DIARY_EDIT_CHARS} chars)`,
        });
        return;
      }
      const result = await this.options.diaryService.generateSetsunaNote(
        logicDate,
        userText,
        this.now(),
      );
      if (!result.ok) {
        this.sendJson(res, result.status, { error: result.error });
        return;
      }
      this.sendJson(res, 200, {
        ok: true,
        diary: result.diary,
      });
      return;
    }

    const diaryAnySegmentMatch = pathname.match(/^\/api\/v1\/diaries\/([^/]+)$/);
    if (method === "DELETE" && diaryAnySegmentMatch) {
      const logicDate = decodeURIComponent(diaryAnySegmentMatch[1]);
      if (!isValidLogicDate(logicDate)) {
        this.sendJson(res, 400, { error: "Invalid logic_date format (expected YYYY-MM-DD)" });
        return;
      }
      let deleted = false;
      if (this.options.diaryService) {
        deleted = this.options.diaryService.deleteDiary(logicDate);
      } else {
        const delDb = this.options.stateDb.deleteDiary(logicDate);
        let delFile = false;
        if (this.options.diaryDir) {
          const fp = path.join(this.options.diaryDir, `${logicDate}.md`);
          if (fs.existsSync(fp)) {
            fs.unlinkSync(fp);
            delFile = true;
          }
        }
        deleted = delDb || delFile;
      }
      this.sendJson(res, 200, { ok: true, logic_date: logicDate, deleted });
      return;
    }

    if (method === "PUT" && diaryAnySegmentMatch) {
      const logicDate = decodeURIComponent(diaryAnySegmentMatch[1]);
      if (!isValidLogicDate(logicDate)) {
        this.sendJson(res, 400, { error: "Invalid logic_date format (expected YYYY-MM-DD)" });
        return;
      }
      const body = await this.readJsonBody(req, 256 * 1024);
      const contentMd = typeof body?.content_md === "string" ? body.content_md : "";
      if (!contentMd.trim() || contentMd.length > MAX_DIARY_EDIT_CHARS) {
        this.sendJson(res, 400, {
          error: `content_md must be a non-empty string (<= ${MAX_DIARY_EDIT_CHARS} chars)`,
        });
        return;
      }
      const nowMs = this.now();
      let savedDiary;
      if (this.options.diaryService) {
        savedDiary = this.options.diaryService.saveEditedDiary(logicDate, contentMd, nowMs).diary;
      } else {
        const existing = this.options.stateDb.getDiary(logicDate);
        const updatedAt = new Date(nowMs).toISOString();
        this.options.stateDb.upsertDiary({
          logic_date: logicDate,
          title: existing?.title ?? `${logicDate} 雪菜的日记`,
          mood_tag: existing?.mood_tag ?? "温暖",
          has_nightmare: existing ? existing.has_nightmare === 1 : false,
          content_md: contentMd,
          append_count: existing?.append_count ?? 0,
          updated_at: updatedAt,
        });
        const dir = this.options.diaryDir;
        if (dir) {
          if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
          const fp = path.join(dir, `${logicDate}.md`);
          const tmp = `${fp}.tmp`;
          fs.writeFileSync(tmp, contentMd, "utf8");
          fs.renameSync(tmp, fp);
        }
        savedDiary = this.options.stateDb.getDiary(logicDate)!;
      }
      const savedNote =
        (savedDiary.setsuna_note ?? "").trim() || extractSetsunaNote(savedDiary.content_md);
      this.sendJson(res, 200, {
        ok: true,
        diary: {
          logic_date: savedDiary.logic_date,
          title: savedDiary.title,
          mood_tag: savedDiary.mood_tag,
          has_nightmare: savedDiary.has_nightmare === 1,
          stage: savedDiary.stage || "finalized",
          draft_v1_md: savedDiary.draft_v1_md ?? "",
          pure_user_text: extractPureDiaryDraft(savedDiary.content_md),
          setsuna_note: savedNote,
          content_md: savedDiary.content_md,
          append_count: savedDiary.append_count,
          updated_at: savedDiary.updated_at,
        },
      });
      return;
    }

    const diaryDateMatch = pathname.match(/^\/api\/v1\/diaries\/(\d{4}-\d{2}-\d{2})$/);
    if (method === "GET" && diaryDateMatch) {
      const logicDate = diaryDateMatch[1];
      const diary = this.options.stateDb.getDiary(logicDate);
      if (!diary) {
        this.sendJson(res, 404, { error: "Diary not found" });
        return;
      }
      const cards = this.options.stateDb.getMemoryCardsByLogicDate(logicDate);
      const noteText = (diary.setsuna_note ?? "").trim() || extractSetsunaNote(diary.content_md);
      this.sendJson(res, 200, {
        diary: {
          logic_date: diary.logic_date,
          title: diary.title,
          mood_tag: diary.mood_tag,
          has_nightmare: diary.has_nightmare === 1,
          stage: diary.stage || "finalized",
          draft_v1_md: diary.draft_v1_md ?? "",
          pure_user_text: extractPureDiaryDraft(diary.content_md),
          setsuna_note: noteText,
          content_md: diary.content_md,
          append_count: diary.append_count,
          updated_at: diary.updated_at,
        },
        memory_cards: cards,
      });
      return;
    }

    // ── App 备用聊天接口（与 QQ 共享同一 owner_private 大脑）──
    if (method === "GET" && pathname === "/api/v1/chat/history") {
      const limitRaw = Number(parsedUrl.searchParams.get("limit") ?? "40");
      const limit = Math.min(100, Math.max(1, Number.isFinite(limitRaw) ? Math.round(limitRaw) : 40));
      const beforeIdParam = parsedUrl.searchParams.get("before_id");
      let beforeId: number | undefined;
      if (beforeIdParam !== null && beforeIdParam.trim() !== "") {
        const parsed = Number(beforeIdParam);
        if (!Number.isInteger(parsed) || parsed <= 0) {
          this.sendJson(res, 400, { error: "Invalid before_id" });
          return;
        }
        beforeId = parsed;
      }
      const history = this.options.stateDb.getRpTurnsHistory("owner_private", { limit, beforeId });
      this.sendJson(res, 200, {
        ok: true,
        items: history.items.map((row) => ({
          turn_id: row.turn_id,
          logic_date: row.logic_date,
          role: row.role,
          content: row.content,
          has_media: row.has_media === 1,
          media_url: row.media_url ?? null,
          created_at: row.created_at,
        })),
        has_more: history.has_more,
      });
      return;
    }

    const chatMediaMatch = pathname.match(/^\/api\/v1\/chat\/media\/(.+)$/);
    if (method === "GET" && chatMediaMatch) {
      const mediaDir = this.getChatMediaRoot();
      const safeName = validateStickerFilename(decodeURIComponent(chatMediaMatch[1]));
      if (!mediaDir || !safeName) {
        this.sendJson(res, 400, { error: "Invalid chat media filename" });
        return;
      }
      const target = path.join(mediaDir, safeName);
      if (!fs.existsSync(target)) {
        this.sendJson(res, 404, { error: "Chat media not found" });
        return;
      }
      const st = fs.lstatSync(target);
      if (st.isSymbolicLink() || !st.isFile()) {
        this.sendJson(res, 400, { error: "Invalid chat media target" });
        return;
      }
      const ext = path.extname(safeName).toLowerCase();
      res.writeHead(200, {
        "content-type": STICKER_MIME_BY_EXT[ext] ?? "application/octet-stream",
        "content-length": String(st.size),
        "cache-control": "private, max-age=86400",
      });
      fs.createReadStream(target).pipe(res);
      return;
    }

    if (method === "POST" && pathname === "/api/v1/chat/send") {
      if (!this.options.handleDirectOwnerChat) {
        this.sendJson(res, 501, { error: "Direct chat handler not configured" });
        return;
      }
      const body = await this.readJsonBody(req, 8 * 1024 * 1024);
      if (!body) {
        this.sendJson(res, 400, { error: "Invalid JSON body or payload too large" });
        return;
      }
      const text = typeof body.text === "string" ? body.text.trim() : "";
      const imageBase64 = typeof body.image_base64 === "string" ? body.image_base64.trim() : "";
      const imageMime = typeof body.image_mime === "string" ? body.image_mime.trim() : undefined;

      if (!text && !imageBase64) {
        this.sendJson(res, 400, { error: "At least one of text or image_base64 is required" });
        return;
      }

      let imageBuffer: Buffer | undefined;
      if (imageBase64) {
        const cleaned = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "");
        const buf = Buffer.from(cleaned, "base64");
        if (buf.byteLength === 0 || buf.byteLength > MAX_CHAT_IMAGE_BYTES) {
          this.sendJson(res, 400, { error: "Decoded image size must be between 1B and 5MB" });
          return;
        }
        imageBuffer = buf;
      }

      const result = await this.options.handleDirectOwnerChat({
        text: text || undefined,
        imageBuffer,
        imageMime,
        nowMs: this.now(),
      });
      this.sendJson(res, 200, {
        ok: true,
        replies: result.replies,
        sticker: result.sticker,
        user_turn_id: result.user_turn_id,
        user_media_url: result.user_media_url,
        media_url: result.user_media_url,
        assistant_turn_ids: result.assistant_turn_ids,
        created_at: result.created_at,
      });
      return;
    }

    // ── Bangumi 封面安全代理（SSRF 严格白名单 https://lain.bgm.tv/ + 磁盘缓存）──
    if (method === "GET" && pathname === "/api/v1/bangumi/cover") {
      const rawUrl = parsedUrl.searchParams.get("url") ?? "";
      const validUrl = validateBangumiCoverUrl(rawUrl);
      if (!validUrl) {
        this.sendJson(res, 400, { error: "Invalid Bangumi cover URL (only https://lain.bgm.tv/ is allowed)" });
        return;
      }
      const cacheDir = this.getBgmCoverCacheRoot();
      const cacheKey = crypto.createHash("sha256").update(validUrl.toString(), "utf8").digest("hex");
      const binPath = cacheDir ? path.join(cacheDir, `${cacheKey}.bin`) : null;
      const metaPath = cacheDir ? path.join(cacheDir, `${cacheKey}.meta`) : null;

      if (binPath && metaPath && fs.existsSync(binPath) && fs.existsSync(metaPath)) {
        try {
          const ct = fs.readFileSync(metaPath, "utf8").trim() || "image/jpeg";
          const st = fs.statSync(binPath);
          res.writeHead(200, {
            "content-type": ct,
            "content-length": String(st.size),
            "cache-control": "public, max-age=86400",
          });
          fs.createReadStream(binPath).pipe(res);
          return;
        } catch {
          // 缓存损坏时回退重新拉取
        }
      }

      const fetchImpl = this.options.bgmCoverFetchImpl ?? fetch;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      try {
        let upstream = await fetchImpl(validUrl.toString(), {
          headers: { "User-Agent": BANGUMI_USER_AGENT },
          redirect: "manual",
          signal: controller.signal,
        });
        if (upstream.status >= 300 && upstream.status < 400) {
          const loc = upstream.headers.get("location") ?? "";
          const nextValid = validateBangumiCoverUrl(loc);
          if (!nextValid) {
            this.sendJson(res, 400, { error: "Redirect target outside lain.bgm.tv whitelist" });
            return;
          }
          upstream = await fetchImpl(nextValid.toString(), {
            headers: { "User-Agent": BANGUMI_USER_AGENT },
            redirect: "error",
            signal: controller.signal,
          });
        }
        if (!upstream.ok) {
          this.sendJson(res, 502, { error: `Upstream cover HTTP ${upstream.status}` });
          return;
        }
        const buf = Buffer.from(await upstream.arrayBuffer());
        if (buf.byteLength === 0 || buf.byteLength > MAX_CHAT_IMAGE_BYTES) {
          this.sendJson(res, 502, { error: "Upstream cover size invalid (>5MB or empty)" });
          return;
        }
        const rawCt = (upstream.headers.get("content-type") ?? "image/jpeg").split(";")[0].trim();
        const ct = rawCt.startsWith("image/") ? rawCt : "image/jpeg";
        if (cacheDir && binPath && metaPath) {
          fs.mkdirSync(cacheDir, { recursive: true });
          const tmpBin = `${binPath}.tmp`;
          fs.writeFileSync(tmpBin, buf);
          fs.renameSync(tmpBin, binPath);
          fs.writeFileSync(metaPath, ct, "utf8");
        }
        res.writeHead(200, {
          "content-type": ct,
          "content-length": String(buf.byteLength),
          "cache-control": "public, max-age=86400",
        });
        res.end(buf);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.sendJson(res, 502, { error: `Failed to fetch Bangumi cover: ${msg}` });
      } finally {
        clearTimeout(timer);
      }
      return;
    }

    // ── Bangumi 结构化在看列表 ──
    if (method === "GET" && pathname === "/api/v1/bangumi/watching") {
      if (!this.options.bangumiService) {
        this.sendJson(res, 200, { ok: true, configured: false, items: [] });
        return;
      }
      try {
        const watching = await this.options.bangumiService.getWatchingStructured(this.now());
        this.sendJson(res, 200, {
          ok: true,
          configured: watching.configured,
          items: watching.items,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.sendJson(res, 502, { ok: false, error: msg });
      }
      return;
    }

    // ── VPS 轻量日记中转同步接口（方案 A）──
    if (pathname === "/api/v1/sync/manifest" && method === "GET") {
      const relayRoot = this.getSyncRelayRoot();
      if (!relayRoot) {
        this.sendJson(res, 501, { error: "Sync relay directory not configured" });
        return;
      }
      fs.mkdirSync(relayRoot, { recursive: true });
      const files = this.scanSyncRelayManifest(relayRoot);
      this.sendJson(res, 200, { ok: true, files });
      return;
    }

    if (pathname === "/api/v1/sync/file") {
      const relayRoot = this.getSyncRelayRoot();
      if (!relayRoot) {
        this.sendJson(res, 501, { error: "Sync relay directory not configured" });
        return;
      }
      const rawRel = parsedUrl.searchParams.get("path") ?? "";
      const safeRel = validateSyncRelPath(rawRel);
      const target = safeRel ? resolveSafeSyncTarget(relayRoot, safeRel) : null;
      if (!safeRel || !target) {
        this.sendJson(res, 400, { error: "Invalid sync path" });
        return;
      }

      if (method === "PUT") {
        const rawRes = await this.readRawBody(req, MAX_SYNC_FILE_BYTES);
        if (!rawRes.ok) {
          this.sendJson(
            res,
            rawRes.overflow ? 413 : 400,
            { error: rawRes.overflow ? "File exceeds 30MB limit" : "Failed to read request body" },
          );
          return;
        }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        // 再次验证父目录与目标均无符号链接逃逸
        if (!resolveSafeSyncTarget(relayRoot, safeRel)) {
          this.sendJson(res, 400, { error: "Invalid sync path" });
          return;
        }
        const tmpPath = `${target}.${crypto.randomBytes(6).toString("hex")}.tmp`;
        fs.writeFileSync(tmpPath, rawRes.buffer);
        fs.renameSync(tmpPath, target);
        const stat = fs.statSync(target);
        const sha256 = crypto.createHash("sha256").update(rawRes.buffer).digest("hex");
        this.sendJson(res, 200, {
          ok: true,
          path: safeRel,
          size: rawRes.buffer.byteLength,
          sha256,
          mtime_ms: Math.round(stat.mtimeMs),
        });
        return;
      }

      if (method === "GET") {
        if (!fs.existsSync(target)) {
          this.sendJson(res, 404, { error: "File not found" });
          return;
        }
        const st = fs.lstatSync(target);
        if (st.isSymbolicLink() || !st.isFile()) {
          this.sendJson(res, 400, { error: "Invalid sync target" });
          return;
        }
        const ext = path.extname(safeRel).toLowerCase();
        res.writeHead(200, {
          "content-type": SYNC_MIME_BY_EXT[ext] ?? "application/octet-stream",
          "content-length": String(st.size),
        });
        fs.createReadStream(target).pipe(res);
        return;
      }

      if (method === "DELETE") {
        if (!fs.existsSync(target)) {
          this.sendJson(res, 200, { ok: true, deleted: false });
          return;
        }
        const st = fs.lstatSync(target);
        if (st.isSymbolicLink() || !st.isFile()) {
          this.sendJson(res, 400, { error: "Invalid sync target" });
          return;
        }
        fs.unlinkSync(target);
        this.sendJson(res, 200, { ok: true, deleted: true });
        return;
      }
    }

    // ── 白名单纯功能设置（GET / PUT /api/v1/settings）──
    if (pathname === "/api/v1/settings") {
      if (method === "GET") {
        if (!this.options.getSafeSettings) {
          this.sendJson(res, 501, { error: "Settings handler not configured" });
          return;
        }
        this.sendJson(res, 200, { settings: this.options.getSafeSettings() });
        return;
      }
      if (method === "PUT") {
        if (!this.options.updateSafeSettings) {
          this.sendJson(res, 501, { error: "Settings handler not configured" });
          return;
        }
        const body = await this.readJsonBody(req, 32_768);
        if (!body) {
          this.sendJson(res, 400, { error: "Invalid JSON body" });
          return;
        }
        const result = this.options.updateSafeSettings(body);
        this.sendJson(res, 200, {
          ok: true,
          settings: result.settings,
          ignoredKeys: result.ignoredKeys,
        });
        return;
      }
    }

    // ── 表情包库管理（GET / POST / DELETE / 文件预览）──
    if (pathname === "/api/v1/stickers") {
      const dir = this.options.stickersDir;
      if (!dir) {
        this.sendJson(res, 501, { error: "Stickers directory not configured" });
        return;
      }
      if (method === "GET") {
        const list = this.options.stickerEngine
          ? this.options.stickerEngine.scanStickers()
          : [];
        const items = list.map((s) => {
          const stat = fs.existsSync(s.filePath) ? fs.statSync(s.filePath) : null;
          return {
            filename: s.fileName,
            tags: s.tags,
            sizeBytes: stat?.size ?? 0,
            previewUrl: `/api/v1/stickers/file/${encodeURIComponent(s.fileName)}`,
          };
        });
        this.sendJson(res, 200, { items });
        return;
      }
      if (method === "POST") {
        const body = await this.readJsonBody(req, 8 * 1024 * 1024);
        if (!body || typeof body.filename !== "string" || typeof body.content_base64 !== "string") {
          this.sendJson(res, 400, { error: "Required fields: filename, content_base64" });
          return;
        }
        const safeName = validateStickerFilename(body.filename);
        if (!safeName) {
          this.sendJson(res, 400, {
            error: "Invalid filename (must be single-segment .png/.jpg/.jpeg/.gif/.webp)",
          });
          return;
        }
        const b64Clean = body.content_base64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "");
        const buf = Buffer.from(b64Clean, "base64");
        if (buf.byteLength === 0 || buf.byteLength > MAX_STICKER_BYTES) {
          this.sendJson(res, 400, { error: "Image size must be between 1B and 5MB" });
          return;
        }
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }
        const dest = path.join(dir, safeName);
        fs.writeFileSync(dest, buf);
        this.options.stickerEngine?.scanStickers();
        this.sendJson(res, 201, {
          ok: true,
          filename: safeName,
          tags: parseStickerTagsFromFilename(safeName),
          sizeBytes: buf.byteLength,
          previewUrl: `/api/v1/stickers/file/${encodeURIComponent(safeName)}`,
        });
        return;
      }
    }

    const stickerFileMatch = pathname.match(/^\/api\/v1\/stickers\/file\/(.+)$/);
    if (method === "GET" && stickerFileMatch) {
      const dir = this.options.stickersDir;
      const safeName = validateStickerFilename(decodeURIComponent(stickerFileMatch[1]));
      if (!dir || !safeName) {
        this.sendJson(res, 400, { error: "Invalid sticker filename" });
        return;
      }
      const target = path.join(dir, safeName);
      if (!fs.existsSync(target)) {
        this.sendJson(res, 404, { error: "Sticker not found" });
        return;
      }
      const ext = path.extname(safeName).toLowerCase();
      res.writeHead(200, { "content-type": STICKER_MIME_BY_EXT[ext] ?? "application/octet-stream" });
      fs.createReadStream(target).pipe(res);
      return;
    }

    const stickerDelMatch = pathname.match(/^\/api\/v1\/stickers\/(.+)$/);
    if (method === "DELETE" && stickerDelMatch) {
      const dir = this.options.stickersDir;
      const safeName = validateStickerFilename(decodeURIComponent(stickerDelMatch[1]));
      if (!dir || !safeName) {
        this.sendJson(res, 400, { error: "Invalid sticker filename" });
        return;
      }
      const target = path.join(dir, safeName);
      if (!fs.existsSync(target)) {
        this.sendJson(res, 404, { error: "Sticker not found" });
        return;
      }
      fs.unlinkSync(target);
      this.options.stickerEngine?.scanStickers();
      this.sendJson(res, 200, { ok: true, deleted: safeName });
      return;
    }

    // ── 定时提醒管理 ──
    if (pathname === "/api/v1/reminders") {
      if (method === "GET") {
        this.sendJson(res, 200, { items: this.options.stateDb.listReminders() });
        return;
      }
      if (method === "POST") {
        if (!this.options.reminderService) {
          this.sendJson(res, 501, { error: "ReminderService not configured" });
          return;
        }
        const body = await this.readJsonBody(req, 16_384);
        const content = typeof body?.content === "string" ? body.content.trim() : "";
        const timeExpr = typeof body?.time_expr === "string" ? body.time_expr.trim() : "";
        if (!content || !timeExpr) {
          this.sendJson(res, 400, { error: "Required fields: content, time_expr" });
          return;
        }
        const outcome = this.options.reminderService.handleAction(
          "owner_private",
          { type: "create", text: content, time_expr: timeExpr, ambiguous: false },
          this.now(),
        );
        if (outcome.ambiguous || !outcome.createdId) {
          this.sendJson(res, 400, {
            error: "无法解析时间表达式，请使用如 '明天 08:00'、'30分钟后'、'每天 09:00' 或 'YYYY-MM-DD HH:mm'",
          });
          return;
        }
        this.sendJson(res, 201, { ok: true, reminder_id: outcome.createdId });
        return;
      }
    }

    const reminderDelMatch = pathname.match(/^\/api\/v1\/reminders\/(\d+)$/);
    if (method === "DELETE" && reminderDelMatch) {
      const id = Number(reminderDelMatch[1]);
      this.options.stateDb.updateReminderStatus(id, "cancelled");
      this.sendJson(res, 200, { ok: true, reminder_id: id, status: "cancelled" });
      return;
    }

    // ── 雪菜长期记忆管理 ──
    if (method === "GET" && pathname === "/api/v1/memory") {
      this.sendJson(res, 200, {
        facts: this.options.stateDb.listProfileFacts(100),
        cards: this.options.stateDb.getRecentMemoryCards(30),
      });
      return;
    }

    const factMatch = pathname.match(/^\/api\/v1\/memory\/facts\/(\d+)$/);
    if (factMatch) {
      const id = Number(factMatch[1]);
      if (method === "PUT") {
        const body = await this.readJsonBody(req, 16_384);
        if (!body) {
          this.sendJson(res, 400, { error: "Invalid JSON body" });
          return;
        }
        const ok = this.options.stateDb.updateProfileFact(id, {
          category: typeof body.category === "string" ? body.category.trim() : undefined,
          fact_text: typeof body.fact_text === "string" ? body.fact_text.trim() : undefined,
          weight: typeof body.weight === "number" ? body.weight : undefined,
        });
        this.sendJson(res, ok ? 200 : 404, ok ? { ok: true, fact_id: id } : { error: "Fact not found" });
        return;
      }
      if (method === "DELETE") {
        const ok = this.options.stateDb.deleteProfileFact(id);
        this.sendJson(res, ok ? 200 : 404, ok ? { ok: true, fact_id: id } : { error: "Fact not found" });
        return;
      }
    }

    const cardDelMatch = pathname.match(/^\/api\/v1\/memory\/cards\/(\d+)$/);
    if (method === "DELETE" && cardDelMatch) {
      const id = Number(cardDelMatch[1]);
      const ok = this.options.stateDb.deleteMemoryCard(id);
      this.sendJson(res, ok ? 200 : 404, ok ? { ok: true, card_id: id } : { error: "Card not found" });
      return;
    }

    // ── 审计日志 ──
    if (method === "GET" && pathname === "/api/v1/audit") {
      const limitRaw = Number(parsedUrl.searchParams.get("limit") ?? "20");
      const limit = Math.min(100, Math.max(1, Number.isFinite(limitRaw) ? Math.round(limitRaw) : 20));
      const rows = this.options.stateDb.listAuditLogs(limit);
      this.sendJson(res, 200, {
        items: rows.map((r) => {
          let payload: unknown = null;
          try {
            payload = JSON.parse(r.payload_json);
          } catch {
            payload = { raw: r.payload_json };
          }
          return {
            log_id: r.log_id,
            scope: r.scope,
            turn_id: r.turn_id,
            created_at: r.created_at,
            createdAtBeijing: formatBeijingTimestamp(r.created_at),
            payload,
          };
        }),
      });
      return;
    }

    // ── 提示词透视（Prompt Inspector）：实时调用列表 / 单条全文详情 / 静态模板总览 ──
    if (method === "GET" && pathname === "/api/v1/prompts/traces") {
      const channel = (parsedUrl.searchParams.get("channel") ?? "all").toLowerCase();
      const limitRaw = Number(parsedUrl.searchParams.get("limit") ?? "40");
      const beforeIdRaw = Number(parsedUrl.searchParams.get("before_id") ?? "0");
      const listed = this.options.stateDb.listPromptTraces({
        channel,
        limit: Number.isFinite(limitRaw) ? limitRaw : 40,
        beforeId: Number.isFinite(beforeIdRaw) && beforeIdRaw > 0 ? beforeIdRaw : undefined,
      });
      this.sendJson(res, 200, {
        ok: true,
        items: listed.items.map((it) => ({
          ...it,
          createdAtBeijing: formatBeijingTimestamp(it.created_at),
        })),
        has_more: listed.has_more,
      });
      return;
    }

    const traceDetailMatch = pathname.match(/^\/api\/v1\/prompts\/traces\/(\d+)$/);
    if (method === "GET" && traceDetailMatch) {
      const traceId = Number(traceDetailMatch[1]);
      const row = this.options.stateDb.getPromptTraceById(traceId);
      if (!row) {
        this.sendJson(res, 404, { ok: false, error: "Prompt trace not found" });
        return;
      }
      this.sendJson(res, 200, {
        ok: true,
        trace: {
          ...row,
          createdAtBeijing: formatBeijingTimestamp(row.created_at),
        },
      });
      return;
    }

    if (method === "GET" && pathname === "/api/v1/prompts/templates") {
      const items = this.options.getPromptTemplates ? this.options.getPromptTemplates() : [];
      this.sendJson(res, 200, { ok: true, items });
      return;
    }

    // ── 动态拉取主大脑可用模型清单（支持 /api/v1/models/primary 及兼容别名 /api/v1/models/agy）──
    if (method === "GET" && (pathname === "/api/v1/models/primary" || pathname === "/api/v1/models/agy")) {
      const refreshParam = (parsedUrl.searchParams.get("refresh") ?? "").toLowerCase();
      const forceRefresh = refreshParam === "1" || refreshParam === "true";
      const result = await this.options.agyClient.listAvailableModels(forceRefresh, this.now());
      this.sendJson(res, 200, result);
      return;
    }

    // ── 手动动作（POST /api/v1/actions/*）──
    if (method === "POST" && pathname === "/api/v1/actions/test-custom-api") {
      if (!this.options.testCustomApi) {
        this.sendJson(res, 501, { error: "Custom API test handler not configured" });
        return;
      }
      const body = await this.readJsonBody(req, 16_384);
      const target = body?.target;
      if (target !== "primary" && target !== "router" && target !== "vision") {
        this.sendJson(res, 400, { error: "target must be 'primary', 'router', or 'vision'" });
        return;
      }
      const result = await this.options.testCustomApi({
        target,
        base_url: typeof body?.base_url === "string" ? body.base_url : undefined,
        model: typeof body?.model === "string" ? body.model : undefined,
        api_key: typeof body?.api_key === "string" ? body.api_key : undefined,
      });
      this.sendJson(res, 200, result);
      return;
    }

    if (method === "POST" && pathname === "/api/v1/actions/agy-usage") {
      const report = await this.options.agyClient.checkAgyUsage(this.now());
      const groupDailyAgy = this.options.getGroupDailyAgyUsage?.() ?? null;
      this.sendJson(res, 200, { ...report, groupDailyAgy });
      return;
    }

    // ── 雪菜「相处默契自进化层」（5 个强鉴权接口）──
    if (pathname === "/api/v1/persona/evolution") {
      if (method === "GET") {
        const status = this.options.personaEvolutionService
          ? this.options.personaEvolutionService.getStatus()
          : {
              enabled: true,
              mode: "auto" as const,
              max_active: MAX_ACTIVE_EVOLUTION_NOTES,
              last_evolved_at: this.options.stateDb.getKv("last_persona_evolution_at") ?? null,
              items: this.options.stateDb.listEvolutionNotes(),
            };
        this.sendJson(res, 200, { ok: true, ...status });
        return;
      }
      if (method === "POST") {
        const body = await this.readJsonBody(req, 16_384);
        const content = typeof body?.content === "string" ? body.content.trim() : "";
        if (!content || content.length > 45) {
          this.sendJson(res, 400, { error: "content is required and must be <= 45 chars" });
          return;
        }
        const catRaw = typeof body?.category === "string" ? body.category.trim() : "相处偏好";
        const category = VALID_EVOLUTION_CATEGORIES.has(catRaw) ? catRaw : "相处偏好";
        const status = body?.status === "pending" ? "pending" : "active";
        const pinned = Boolean(body?.pinned);
        const nowIso = new Date(this.now()).toISOString();
        const noteId = this.options.stateDb.insertEvolutionNote({
          category,
          content,
          status,
          pinned,
          confidence: pinned ? 95 : 80,
          created_at: nowIso,
          updated_at: nowIso,
        });
        this.sendJson(res, 201, {
          ok: true,
          note_id: noteId,
          items: this.options.stateDb.listEvolutionNotes(),
        });
        return;
      }
    }

    if (method === "POST" && pathname === "/api/v1/persona/evolution/run") {
      if (!this.options.personaEvolutionService) {
        this.sendJson(res, 501, { error: "PersonaEvolutionService not configured" });
        return;
      }
      const runRes = await this.options.personaEvolutionService.evolveNow(this.now());
      this.sendJson(res, 200, { ok: true, ...runRes });
      return;
    }

    const evoIdMatch = pathname.match(/^\/api\/v1\/persona\/evolution\/(\d+)$/);
    if (evoIdMatch) {
      const noteId = Number(evoIdMatch[1]);
      if (method === "PUT") {
        const body = await this.readJsonBody(req, 16_384);
        if (!body) {
          this.sendJson(res, 400, { error: "Invalid JSON body" });
          return;
        }
        const ok = this.options.stateDb.updateEvolutionNote(noteId, {
          category:
            typeof body.category === "string" && VALID_EVOLUTION_CATEGORIES.has(body.category.trim())
              ? body.category.trim()
              : undefined,
          content: typeof body.content === "string" ? body.content.trim().slice(0, 45) : undefined,
          status:
            body.status === "active" || body.status === "pending" ? body.status : undefined,
          pinned: typeof body.pinned === "boolean" ? body.pinned : undefined,
          updated_at: new Date(this.now()).toISOString(),
        });
        this.sendJson(
          res,
          ok ? 200 : 404,
          ok ? { ok: true, note_id: noteId, items: this.options.stateDb.listEvolutionNotes() } : { error: "Evolution note not found" },
        );
        return;
      }
      if (method === "DELETE") {
        const ok = this.options.stateDb.deleteEvolutionNote(noteId);
        this.sendJson(
          res,
          ok ? 200 : 404,
          ok ? { ok: true, note_id: noteId } : { error: "Evolution note not found" },
        );
        return;
      }
    }

    if (method === "POST" && pathname === "/api/v1/actions/diary-now") {
      if (!this.options.diaryService) {
        this.sendJson(res, 501, { error: "DiaryService not configured" });
        return;
      }
      const body = await this.readJsonBody(req, 16_384);
      let logicDate: string | undefined;
      if (body && body.logic_date !== undefined && body.logic_date !== null && body.logic_date !== "") {
        if (typeof body.logic_date !== "string" || !isValidLogicDate(body.logic_date.trim())) {
          this.sendJson(res, 400, { error: "Invalid logic_date format (expected YYYY-MM-DD)" });
          return;
        }
        logicDate = body.logic_date.trim();
      }
      const forceRegenerate = body?.force_regenerate === true;
      const resDiary = await this.options.diaryService.trigger("manual", {
        logicDate,
        nowMs: this.now(),
        forceRegenerate,
      });
      this.sendJson(res, 200, { ok: true, result: resDiary });
      return;
    }

    if (method === "POST" && pathname === "/api/v1/actions/reset-session") {
      if (!this.options.compactAndResetSession) {
        this.options.agyClient.resetSession();
        this.sendJson(res, 200, { ok: true, compressed: false, archivedCount: 0, sessionReset: true });
        return;
      }
      const result = await this.options.compactAndResetSession();
      this.sendJson(res, 200, { ok: true, ...result });
      return;
    }

    if (method === "POST" && pathname === "/api/v1/actions/backup-now") {
      if (!fs.existsSync(FIXED_BACKUP_SCRIPT_PATH)) {
        this.sendJson(res, 404, { error: "Backup script not found on this host" });
        return;
      }
      const out = await new Promise<{ ok: boolean; stdout: string; stderr: string }>((resolve) => {
        execFile("/bin/bash", [FIXED_BACKUP_SCRIPT_PATH], { timeout: 60_000 }, (err, stdout, stderr) => {
          resolve({
            ok: !err,
            stdout: String(stdout ?? "").trim(),
            stderr: String(stderr ?? "").trim(),
          });
        });
      });
      this.sendJson(res, out.ok ? 200 : 500, out);
      return;
    }

    this.sendJson(res, 404, { error: "Not Found" });
  }

  private isAuthenticated(req: http.IncomingMessage): boolean {
    const auth = req.headers.authorization;
    if (typeof auth === "string" && auth.startsWith("Bearer ") && this.options.authToken) {
      const token = auth.slice(7).trim();
      if (token && timingSafeTokenEqual(token, this.options.authToken)) {
        return true;
      }
    }
    const cookieVal = this.extractCookie(req, SESSION_COOKIE_NAME);
    if (cookieVal && this.verifySessionCookie(cookieVal)) {
      return true;
    }
    return false;
  }

  private signSessionCookie(): string {
    const payload = `owner:${this.now()}`;
    const sig = crypto
      .createHmac("sha256", this.cookieSecret)
      .update(payload)
      .digest("hex");
    return `${Buffer.from(payload, "utf8").toString("base64url")}.${sig}`;
  }

  private verifySessionCookie(raw: string): boolean {
    const dot = raw.indexOf(".");
    if (dot <= 0) return false;
    const b64 = raw.slice(0, dot);
    const sig = raw.slice(dot + 1);
    try {
      const payload = Buffer.from(b64, "base64url").toString("utf8");
      const expectedSig = crypto
        .createHmac("sha256", this.cookieSecret)
        .update(payload)
        .digest("hex");
      if (!timingSafeTokenEqual(sig, expectedSig)) return false;
      if (!payload.startsWith("owner:")) return false;
      const issuedMs = Number(payload.slice("owner:".length));
      if (!Number.isFinite(issuedMs)) return false;
      const ageMs = this.now() - issuedMs;
      if (ageMs < -60_000 || ageMs > SESSION_MAX_AGE_MS) return false;
      return true;
    } catch {
      return false;
    }
  }

  private extractCookie(req: http.IncomingMessage, name: string): string | null {
    const header = req.headers.cookie;
    if (!header) return null;
    for (const part of header.split(";")) {
      const idx = part.indexOf("=");
      if (idx > 0 && part.slice(0, idx).trim() === name) {
        return part.slice(idx + 1).trim();
      }
    }
    return null;
  }

  private isIpLocked(ip: string): boolean {
    const st = this.ipFailures.get(ip);
    if (!st) return false;
    if (st.lockedUntilMs > this.now()) return true;
    if (st.lockedUntilMs > 0) {
      this.ipFailures.delete(ip);
    }
    return false;
  }

  private recordAuthFailure(ip: string): boolean {
    const st = this.ipFailures.get(ip) ?? { failures: 0, lockedUntilMs: 0 };
    st.failures += 1;
    if (st.failures >= this.maxFailedAttempts) {
      st.lockedUntilMs = this.now() + this.lockoutMs;
      this.ipFailures.set(ip, st);
      return true;
    }
    this.ipFailures.set(ip, st);
    return false;
  }

  private clearAuthFailures(ip: string): void {
    this.ipFailures.delete(ip);
  }

  private getSyncRelayRoot(): string | null {
    if (this.options.syncRelayDir && this.options.syncRelayDir.trim()) {
      return path.resolve(this.options.syncRelayDir);
    }
    const dbPath = this.options.stateDb.dbPath;
    if (dbPath && dbPath !== ":memory:") {
      return path.resolve(path.dirname(dbPath), "sync_relay");
    }
    return null;
  }

  private getChatMediaRoot(): string | null {
    if (this.options.chatMediaDir && this.options.chatMediaDir.trim()) {
      return path.resolve(this.options.chatMediaDir);
    }
    const dbPath = this.options.stateDb.dbPath;
    if (dbPath && dbPath !== ":memory:") {
      return path.resolve(path.dirname(dbPath), "chat_media");
    }
    return null;
  }

  private getBgmCoverCacheRoot(): string | null {
    if (this.options.bgmCoverCacheDir && this.options.bgmCoverCacheDir.trim()) {
      return path.resolve(this.options.bgmCoverCacheDir);
    }
    const dbPath = this.options.stateDb.dbPath;
    if (dbPath && dbPath !== ":memory:") {
      return path.resolve(path.dirname(dbPath), "bgm_cover_cache");
    }
    return null;
  }

  private scanSyncRelayManifest(
    relayRoot: string,
  ): Array<{ path: string; size: number; sha256: string; mtime_ms: number }> {
    const out: Array<{ path: string; size: number; sha256: string; mtime_ms: number }> = [];
    const walk = (dirAbs: string, relPrefix: string): void => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dirAbs, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        if (ent.isSymbolicLink()) continue;
        const abs = path.join(dirAbs, ent.name);
        const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
        if (ent.isDirectory()) {
          walk(abs, rel);
        } else if (ent.isFile()) {
          if (ent.name.endsWith(".tmp")) continue;
          const safeRel = validateSyncRelPath(rel);
          if (!safeRel) continue;
          const buf = fs.readFileSync(abs);
          const stat = fs.statSync(abs);
          const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
          out.push({
            path: safeRel,
            size: stat.size,
            sha256,
            mtime_ms: Math.round(stat.mtimeMs),
          });
        }
      }
    };
    walk(relayRoot, "");
    out.sort((a, b) => a.path.localeCompare(b.path));
    return out;
  }

  private sendJson(res: http.ServerResponse, status: number, data: unknown): void {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(data));
  }

  private readRawBody(
    req: http.IncomingMessage,
    maxBytes: number,
  ): Promise<{ ok: true; buffer: Buffer } | { ok: false; overflow: boolean }> {
    return new Promise((resolve) => {
      const chunks: Buffer[] = [];
      let total = 0;
      let overflow = false;
      req.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total <= maxBytes) {
          chunks.push(Buffer.from(chunk));
        } else {
          overflow = true;
        }
      });
      req.on("end", () => {
        if (overflow) {
          resolve({ ok: false, overflow: true });
          return;
        }
        resolve({ ok: true, buffer: Buffer.concat(chunks) });
      });
      req.on("error", () => resolve({ ok: false, overflow: false }));
    });
  }

  private readJsonBody(
    req: http.IncomingMessage,
    maxBytes = 65_536,
  ): Promise<Record<string, unknown> | null> {
    return new Promise((resolve) => {
      const chunks: Buffer[] = [];
      let total = 0;
      let overflow = false;
      req.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total <= maxBytes) {
          chunks.push(Buffer.from(chunk));
        } else {
          overflow = true;
        }
      });
      req.on("end", () => {
        if (overflow) {
          resolve(null);
          return;
        }
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
          resolve(
            typeof parsed === "object" && parsed !== null
              ? (parsed as Record<string, unknown>)
              : null,
          );
        } catch {
          resolve(null);
        }
      });
      req.on("error", () => resolve(null));
    });
  }
}
