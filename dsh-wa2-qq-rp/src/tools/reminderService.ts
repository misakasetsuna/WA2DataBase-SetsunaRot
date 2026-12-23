import type { ReminderRow, StateDb } from "../db/stateDb.js";
import type { AgyClient } from "../llm/agyClient.js";
import { runPostCheck, type NameRewriteClient } from "../output/postCheck.js";
import type { MessageScope, MessageTransport, ReminderAction } from "../types.js";
import { formatBeijingFull, getBeijingParts, getLogicDate } from "../utils/time.js";

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

export interface ParsedReminderTime {
  triggerAtUtc: string;
  cronExpr: string | null;
}

/**
 * 按 Asia/Shanghai (UTC+8) 解析常见中文单次/简单周期提醒表达式。
 * 无法确定精确时刻则返回 null（由雪菜反问确认，绝不盲目落库）。
 */
export function parseBeijingTimeExpr(
  expr: string,
  nowMs: number,
): ParsedReminderTime | null {
  const s = expr.trim();
  if (!s) return null;

  // 1. 相对时间：N 分钟后 / N 小时后
  const relMin = s.match(/(\d+)\s*(?:分钟|分)后/);
  if (relMin) {
    const mins = Number(relMin[1]);
    if (mins > 0 && mins <= 10080) {
      return {
        triggerAtUtc: new Date(nowMs + mins * 60_000).toISOString(),
        cronExpr: null,
      };
    }
  }
  const relHour = s.match(/(\d+)\s*(?:小时|钟头)后/);
  if (relHour) {
    const hours = Number(relHour[1]);
    if (hours > 0 && hours <= 720) {
      return {
        triggerAtUtc: new Date(nowMs + hours * 3600_000).toISOString(),
        cronExpr: null,
      };
    }
  }

  // 2. 完整日期时间：YYYY-MM-DD HH:mm
  const isoLike = s.match(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})[日\sT]+(\d{1,2})[:点时](\d{1,2})?/);
  if (isoLike) {
    const y = Number(isoLike[1]);
    const mo = Number(isoLike[2]);
    const d = Number(isoLike[3]);
    const h = Number(isoLike[4]);
    const mi = Number(isoLike[5] ?? "0");
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && h >= 0 && h <= 23 && mi >= 0 && mi <= 59) {
      const utcMs = Date.UTC(y, mo - 1, d, h, mi, 0) - BEIJING_OFFSET_MS;
      return { triggerAtUtc: new Date(utcMs).toISOString(), cronExpr: null };
    }
  }

  // 3. 每天 HH:mm（简单日周期）
  const daily = s.match(/每天\s*(?:早上|上午|中午|下午|晚上)?\s*(\d{1,2})(?:[:点时](\d{1,2})?)?/);
  if (daily) {
    let h = Number(daily[1]);
    const mi = Number(daily[2] ?? "0");
    if (/下午|晚上/.test(s) && h < 12) h += 12;
    if (h >= 0 && h <= 23 && mi >= 0 && mi <= 59) {
      const p = getBeijingParts(nowMs);
      let utcMs = Date.UTC(p.year, p.month - 1, p.day, h, mi, 0) - BEIJING_OFFSET_MS;
      if (utcMs <= nowMs) utcMs += 24 * 3600_000;
      return {
        triggerAtUtc: new Date(utcMs).toISOString(),
        cronExpr: `${mi} ${h} * * *`,
      };
    }
  }

  // 4. 今天 / 今晚 / 明天 / 明早 / 明晚 / 后天 + HH:mm
  const dayRel = s.match(/(今天|今晚|明天|明早|明晚|后天)\s*(早上|上午|中午|下午|晚上)?\s*(\d{1,2})(?:[:点时](\d{1,2})?)?/);
  if (dayRel) {
    const dayWord = dayRel[1];
    const period = dayRel[2] ?? "";
    let h = Number(dayRel[3]);
    const mi = Number(dayRel[4] ?? "0");
    if ((/下午|晚上/.test(period) || dayWord === "今晚" || dayWord === "明晚") && h < 12) h += 12;
    if (h >= 0 && h <= 23 && mi >= 0 && mi <= 59) {
      const p = getBeijingParts(nowMs);
      const dayOffset = dayWord === "后天" ? 2 : dayWord.startsWith("明") ? 1 : 0;
      const utcMs = Date.UTC(p.year, p.month - 1, p.day + dayOffset, h, mi, 0) - BEIJING_OFFSET_MS;
      return { triggerAtUtc: new Date(utcMs).toISOString(), cronExpr: null };
    }
  }

  // 5. YYYY-MM-DD（无小时默认 09:00，含晚上则 20:00）
  const dateOnlyIso = s.match(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?(?:\s*(早上|上午|中午|下午|晚上))?/);
  if (dateOnlyIso) {
    const y = Number(dateOnlyIso[1]);
    const mo = Number(dateOnlyIso[2]);
    const d = Number(dateOnlyIso[3]);
    const period = dateOnlyIso[4] ?? "";
    const h = /晚上/.test(period) ? 20 : 9;
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      const utcMs = Date.UTC(y, mo - 1, d, h, 0, 0) - BEIJING_OFFSET_MS;
      return { triggerAtUtc: new Date(utcMs).toISOString(), cronExpr: null };
    }
  }

  // 6. MM月DD日/号（可选时段与小时；无年份按当前北京年，已过则顺延次年）
  const monthDay = s.match(
    /(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]\s*(早上|上午|中午|下午|晚上)?\s*(?:(\d{1,2})(?:[:点时](\d{1,2})?)?)?/,
  );
  if (monthDay) {
    const mo = Number(monthDay[1]);
    const d = Number(monthDay[2]);
    const period = monthDay[3] ?? "";
    let h = monthDay[4] !== undefined ? Number(monthDay[4]) : /晚上/.test(period) ? 20 : 9;
    const mi = monthDay[5] !== undefined ? Number(monthDay[5]) : 0;
    if (monthDay[4] !== undefined && /下午|晚上/.test(period) && h < 12) h += 12;
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && h >= 0 && h <= 23 && mi >= 0 && mi <= 59) {
      const p = getBeijingParts(nowMs);
      let y = p.year;
      let utcMs = Date.UTC(y, mo - 1, d, h, mi, 0) - BEIJING_OFFSET_MS;
      if (utcMs <= nowMs) {
        y += 1;
        utcMs = Date.UTC(y, mo - 1, d, h, mi, 0) - BEIJING_OFFSET_MS;
      }
      return { triggerAtUtc: new Date(utcMs).toISOString(), cronExpr: null };
    }
  }

  // 7. DD号 / DD日（可选时段与小时；按当前北京月，已过则顺延下月）
  const dayOnly = s.match(
    /(?:^|[^\d月])(\d{1,2})\s*[号日]\s*(早上|上午|中午|下午|晚上)?\s*(?:(\d{1,2})(?:[:点时](\d{1,2})?)?)?/,
  );
  if (dayOnly) {
    const d = Number(dayOnly[1]);
    const period = dayOnly[2] ?? "";
    let h = dayOnly[3] !== undefined ? Number(dayOnly[3]) : /晚上/.test(period) ? 20 : 9;
    const mi = dayOnly[4] !== undefined ? Number(dayOnly[4]) : 0;
    if (dayOnly[3] !== undefined && /下午|晚上/.test(period) && h < 12) h += 12;
    if (d >= 1 && d <= 31 && h >= 0 && h <= 23 && mi >= 0 && mi <= 59) {
      const p = getBeijingParts(nowMs);
      let y = p.year;
      let mo = p.month;
      let utcMs = Date.UTC(y, mo - 1, d, h, mi, 0) - BEIJING_OFFSET_MS;
      if (utcMs <= nowMs) {
        mo += 1;
        if (mo > 12) {
          mo = 1;
          y += 1;
        }
        utcMs = Date.UTC(y, mo - 1, d, h, mi, 0) - BEIJING_OFFSET_MS;
      }
      return { triggerAtUtc: new Date(utcMs).toISOString(), cronExpr: null };
    }
  }

  // 8. 今天/今晚/明天/明早/明晚/后天（无小时兜底：今晚/明晚/晚上默认 20:00，其余默认 09:00）
  const dayNoHour = s.match(/(今天|今晚|明天|明早|明晚|后天)\s*(早上|上午|中午|下午|晚上)?/);
  if (dayNoHour) {
    const dayWord = dayNoHour[1];
    const period = dayNoHour[2] ?? "";
    const p = getBeijingParts(nowMs);
    const dayOffset = dayWord === "后天" ? 2 : dayWord.startsWith("明") ? 1 : 0;
    const h = dayWord === "今晚" || dayWord === "明晚" || /晚上/.test(period) ? 20 : 9;
    const utcMs = Date.UTC(p.year, p.month - 1, p.day + dayOffset, h, 0, 0) - BEIJING_OFFSET_MS;
    return { triggerAtUtc: new Date(utcMs).toISOString(), cronExpr: null };
  }

  return null;
}

export interface ReminderActionOutcome {
  handled: boolean;
  promptHint: string | null;
  createdId?: number;
  ambiguous?: boolean;
}

export interface ReminderServiceOptions {
  stateDb: StateDb;
  ownerQq: string;
  transport: MessageTransport;
  agyClient: AgyClient;
  rewriteClient?: NameRewriteClient;
  pollIntervalMs?: number;
  now?: () => number;
}

/**
 * Owner 专属持久化北京时间提醒服务：
 * - 100% 仅限 owner_private；
 * - 每 30s 扫表，严格按 Asia/Shanghai 解析与触发；
 * - 歧义时间绝不落库，提示雪菜反问确认；
 * - 到点调 agy 生成自然雪菜提醒（不触发 RP 表情包），发送并写入当日 rp_turns。
 */
export class ReminderService {
  private readonly stateDb: StateDb;
  private readonly ownerQq: string;
  private readonly transport: MessageTransport;
  private readonly agyClient: AgyClient;
  private readonly rewriteClient?: NameRewriteClient;
  private readonly pollIntervalMs: number;
  private readonly now: () => number;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(options: ReminderServiceOptions) {
    this.stateDb = options.stateDb;
    this.ownerQq = options.ownerQq;
    this.transport = options.transport;
    this.agyClient = options.agyClient;
    this.rewriteClient = options.rewriteClient;
    this.pollIntervalMs = options.pollIntervalMs ?? 30_000;
    this.now = options.now ?? (() => Date.now());
  }

  public startPolling(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.pollDueReminders();
    }, this.pollIntervalMs);
    this.timer.unref?.();
  }

  public stopPolling(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public handleAction(
    scope: MessageScope,
    action: ReminderAction,
    nowMs = this.now(),
  ): ReminderActionOutcome {
    if (scope !== "owner_private" || action.type === "none") {
      return { handled: false, promptHint: null };
    }

    if (action.type === "list") {
      const pending = this.stateDb.listReminders("pending");
      if (pending.length === 0) {
        return { handled: true, promptHint: "当前没有任何待触发的提醒。" };
      }
      const lines = pending.map(
        (r) => `- #${r.reminder_id} (${formatBeijingFull(Date.parse(r.trigger_at_utc))}): ${r.content}`,
      );
      return { handled: true, promptHint: `当前待触发提醒列表：\n${lines.join("\n")}` };
    }

    if (action.type === "cancel") {
      const pending = this.stateDb.listReminders("pending");
      if (pending.length === 0) {
        return { handled: true, promptHint: "当前没有任何待触发的提醒，自然告诉对方即可。" };
      }

      const kw = (action.text ?? "").trim();

      // 批量全部取消
      if (/^all$/i.test(kw) || /^(?:全部|所有|全删|都取消|全取消)$/.test(kw)) {
        for (const r of pending) {
          this.stateDb.updateReminderStatus(r.reminder_id, "cancelled");
        }
        const names = pending.map((r) => `「${r.content}」`).join("、");
        return {
          handled: true,
          promptHint: `已取消全部 ${pending.length} 条待触发提醒（${names}），简短告知对方即可。`,
        };
      }

      // 4 级智能匹配：1) 编号精确命中 -> 2) 双向包含 -> 3) 内容+日期模糊打分 -> 4) 唯一待触发兜底
      let target: ReminderRow | undefined;

      // 第 1 顺位：编号精确命中（#3 或纯数字 3）
      const idMatch = kw.match(/^#?(\d+)$/) ?? kw.match(/#(\d+)/);
      if (idMatch) {
        const targetId = Number(idMatch[1]);
        target = pending.find((r) => r.reminder_id === targetId);
      }

      const cleanKw = kw
        .replace(/(?:提醒|取消|删除|删掉|去掉|那个|一下|不用|不要|别再|帮我|我|的|了|吧)/g, "")
        .replace(/\s+/g, "")
        .trim();

      // 第 2 顺位：双向包含命中
      if (!target && cleanKw) {
        const biMatches = pending.filter(
          (r) => r.content.includes(cleanKw) || cleanKw.includes(r.content),
        );
        if (biMatches.length === 1) {
          target = biMatches[0];
        }
      }

      // 第 3 顺位：内容 + 日期 2-gram / 词元模糊打分（仅当最高分唯一且 > 0 时命中）
      if (!target && cleanKw.length >= 2) {
        const grams = new Set<string>();
        for (let i = 0; i <= cleanKw.length - 2; i += 1) {
          const g = cleanKw.slice(i, i + 2);
          if (g.trim().length === 2) grams.add(g);
        }
        const numTokens = cleanKw.match(/\d{1,2}/g) ?? [];

        const scored = pending.map((r) => {
          const timeStr = formatBeijingFull(Date.parse(r.trigger_at_utc));
          const haystack = `${r.content} ${timeStr}`;
          let score = 0;
          for (const g of grams) {
            if (haystack.includes(g)) score += 10;
          }
          for (const num of numTokens) {
            const pad = num.padStart(2, "0");
            if (r.content.includes(num) || timeStr.includes(`-${pad}`) || timeStr.includes(`${pad}:`)) {
              score += 6;
            }
          }
          return { row: r, score };
        });

        scored.sort((a, b) => b.score - a.score);
        if (
          scored[0].score > 0 &&
          (scored.length === 1 || scored[0].score > scored[1].score)
        ) {
          target = scored[0].row;
        }
      }

      // 第 4 顺位：全库仅剩 1 条待触发提醒时直接命中
      if (!target && pending.length === 1) {
        target = pending[0];
      }

      if (!target) {
        const lines = pending.map(
          (r) => `- #${r.reminder_id} (${formatBeijingFull(Date.parse(r.trigger_at_utc))}): ${r.content}`,
        );
        return {
          handled: true,
          promptHint: `未唯一匹配到要取消的提醒。当前待触发提醒如下：\n${lines.join("\n")}\n请用自然口吻列出来问对方想取消哪一条。`,
        };
      }

      this.stateDb.updateReminderStatus(target.reminder_id, "cancelled");
      return {
        handled: true,
        promptHint: `已取消提醒 #${target.reminder_id}「${target.content}」（原定 ${formatBeijingFull(Date.parse(target.trigger_at_utc))}），简短告诉对方已经取消即可。`,
      };
    }

    // create
    const content = (action.text ?? "").trim() || "提醒事项";
    const parsed = !action.ambiguous && action.time_expr
      ? parseBeijingTimeExpr(action.time_expr, nowMs)
      : null;

    if (!parsed) {
      return {
        handled: true,
        ambiguous: true,
        promptHint: `对方想设提醒「${content}」，但时间信息还不完整，尚未写入。用日常口吻顺口问一句大概哪天或几点提醒（默认按北京时间，不要反问对方是不是北京时间）。`,
      };
    }

    const id = this.stateDb.insertReminder({
      trigger_at_utc: parsed.triggerAtUtc,
      cron_expr: parsed.cronExpr,
      content,
      status: "pending",
      created_at: new Date(nowMs).toISOString(),
    });

    return {
      handled: true,
      createdId: id,
      ambiguous: false,
      promptHint: `已记下提醒 #${id}：${formatBeijingFull(Date.parse(parsed.triggerAtUtc))} 提醒「${content}」${parsed.cronExpr ? "（每日循环）" : ""}。用日常口吻应一声即可；若时间是替对方挑的默认时间，顺口说一句已帮他定好、想改随时说即可，不必刻意追问。`,
    };
  }

  public async pollDueReminders(nowMs = this.now()): Promise<ReminderRow[]> {
    const due = this.stateDb.getDueReminders(new Date(nowMs).toISOString());
    for (const item of due) {
      // 若为每日循环，滚动到次日同一时间；否则标记为 fired
      if (item.cron_expr) {
        const nextUtc = new Date(Date.parse(item.trigger_at_utc) + 24 * 3600_000).toISOString();
        this.stateDb.updateReminderStatus(item.reminder_id, "pending", nextUtc);
      } else {
        this.stateDb.updateReminderStatus(item.reminder_id, "fired");
      }

      const prompt =
        `你是小木曾雪菜，现在是北京时间 ${formatBeijingFull(nowMs)}。` +
        `之前对方拜托你到点提醒他：「${item.content}」。` +
        `请用自然简短的 QQ 口语提醒他（严禁直呼“春希/春希君/春希くん/北原”，禁 Markdown）。`;

      const gen = await this.agyClient.generate({
        prompt,
        allowSessionReuse: false,
        nowMs,
        traceMeta: { taskType: "reminder_fire", scope: "owner_private" },
      });

      const checked = await runPostCheck({
        text: gen.text,
        scope: "owner_private",
        rewriteClient: this.rewriteClient,
      });

      await this.transport.sendMessage({
        chatType: "private",
        userId: this.ownerQq,
        text: checked.text,
        isRp: false, // 定时提醒严禁触发表情包
      });

      // 写入当日 rp_turns，使后续对话与伪日记知晓这条提醒
      this.stateDb.insertRpTurn({
        scope: "owner_private",
        logic_date: getLogicDate(nowMs),
        role: "assistant",
        content: checked.text,
        created_at: new Date(nowMs).toISOString(),
      });
    }
    return due;
  }
}
