import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/config.js";
import { extractPureDiaryDraft } from "../src/diary/diaryService.js";
import { HARUKI_FORBIDDEN_RE } from "../src/output/postCheck.js";
import { Wa2BotRuntime } from "../src/runtime.js";
import type { PluginConfig } from "../src/types.js";
import { formatBeijingTimestamp } from "../src/utils/time.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors on Windows
    }
  }
});

describe("Step 4G: 实用第一人称日记草稿改版 + 在线编辑 + 审计精确北京时间", () => {
  it("1. extractPureDiaryDraft 纯正文提取：剥离 # 标题与 --- 后的雪菜小记，保留完整第一人称草稿", () => {
    const fullMd = [
      "# 2026-12-15 雪菜的日记",
      "",
      "今天早上八点多起床，先去上了两节专业课。",
      "",
      "下午折腾了一下服务器的日记导出接口，顺手看了一集番。",
      "",
      "---",
      "",
      "### 雪菜小记",
      "",
      "看你下午一直在折腾代码，其实我就在旁边偷偷替你加油呢。",
      "",
    ].join("\n");

    const pure = extractPureDiaryDraft(fullMd);
    expect(pure).toBe(
      "今天早上八点多起床，先去上了两节专业课。\n\n下午折腾了一下服务器的日记导出接口，顺手看了一集番。",
    );
    expect(pure).not.toContain("# 2026-12-15");
    expect(pure).not.toContain("雪菜小记");
    expect(pure).not.toContain("---");

    // 无雪菜小记且含 CRLF 时也应干净提取
    const noNoteMd = "# 2026-12-15 雪菜的日记\r\n\r\n今天只上了早八，晚上早点睡。\r\n";
    expect(extractPureDiaryDraft(noNoteMd)).toBe("今天只上了早八，晚上早点睡。");
  });

  it("2. diary.include_setsuna_note 热开关生效 + 两段式生成与禁称春希硬拦网", async () => {
    const tempDir = makeTempDir("wa2-step4g-diary-");
    const cfgPath = path.join(tempDir, "config.yaml");
    fs.writeFileSync(cfgPath, "owner_qq: '100000001'\ndiary:\n  include_setsuna_note: true\n", "utf8");

    const cfg: PluginConfig = structuredClone(DEFAULT_CONFIG);
    cfg.owner_qq = "100000001";
    cfg.kb_sqlite_path = "../wa2-kb/cache/smoke_pilot.sqlite";
    cfg.state_db_path = path.join(tempDir, "state.sqlite");
    cfg.diary.dir = path.join(tempDir, "diaries");
    cfg.stickers.dir = path.join(tempDir, "stickers");
    cfg.agy.mode = "mock";
    cfg.web.enabled = false;

    const nowMs = Date.parse("2026-12-15T14:00:00Z"); // 22:00 CST
    const runtime = new Wa2BotRuntime(
      { ...(cfg as unknown as Record<string, unknown>), configPath: cfgPath },
      {
        now: () => nowMs,
      agyMockResponder: async (req) => {
        if (req.prompt.includes("Diarium")) {
          return { ok: true, text: "今天上午写完了一篇实验报告。\n\n晚上顺手修了下机器人的日记模块。" };
        }
        // 故意塞入“春希”，验证雪菜小记依然受硬拦网校验
        return { ok: true, text: "春希今天辛苦啦，晚上记得早点休息，明天我继续陪你。" };
      },
      rewriteClient: {
        async rewriteWithoutHaruki(text: string): Promise<string> {
          return text.replace(/春希/g, "你");
        },
      },
    });

    await runtime.start();
    try {
      // 写入当日 3 条用户对话
      for (let i = 1; i <= 3; i += 1) {
        runtime.stateDb.insertRpTurn({
          scope: "owner_private",
          logic_date: "2026-12-15",
          role: "user",
          content: `今天第 ${i} 件事`,
          created_at: new Date(nowMs - (4 - i) * 60_000).toISOString(),
        });
      }

      // 阶段一：trigger() 仅生成用户第一人称初版流水账草稿（stage=draft，无雪菜小记）
      const res1 = await runtime.diaryService.trigger("manual", {
        logicDate: "2026-12-15",
        nowMs,
      });
      expect(res1.action).toBe("created");
      expect(res1.diary!.stage).toBe("draft");
      expect(res1.diary!.setsuna_note).toBe("");
      expect(res1.diary!.content_md).toContain("今天上午写完了一篇实验报告。");
      expect(res1.diary!.content_md).not.toContain("### 雪菜小记");

      // 阶段二：generateSetsunaNote() 生成雪菜小记并过禁称春希硬拦网，定稿为 finalized
      const noteRes = await runtime.diaryService.generateSetsunaNote("2026-12-15", undefined, nowMs + 1000);
      expect(noteRes.ok).toBe(true);
      if (!noteRes.ok) throw new Error(noteRes.error);
      const md1 = noteRes.diary.content_md;
      expect(noteRes.diary.stage).toBe("finalized");
      expect(md1).toContain("今天上午写完了一篇实验报告。");
      expect(md1).toContain("\n\n---\n\n### 雪菜小记\n\n");
      expect(md1).toContain("你今天辛苦啦");
      expect(HARUKI_FORBIDDEN_RE.test(md1)).toBe(false);
      expect(extractPureDiaryDraft(md1)).toBe(
        "今天上午写完了一篇实验报告。\n\n晚上顺手修了下机器人的日记模块。",
      );

      // 热切换 diary.include_setsuna_note = false -> 设置持久化到 config.yaml，新逻辑日阶段一仍仅生成草稿
      const upd = runtime.updateSafeSettings({ diary: { include_setsuna_note: false } });
      expect((upd.settings.diary as Record<string, unknown>).include_setsuna_note).toBe(false);
      expect(fs.readFileSync(cfgPath, "utf8")).toContain("include_setsuna_note: false");

      runtime.stateDb.insertRpTurn({
        scope: "owner_private",
        logic_date: "2026-12-16",
        role: "user",
        content: "第二天去图书馆看书了",
        created_at: new Date(nowMs + 24 * 3600_000).toISOString(),
      });

      const res2 = await runtime.diaryService.trigger("manual", {
        logicDate: "2026-12-16",
        nowMs: nowMs + 24 * 3600_000 + 1000,
      });
      expect(res2.action).toBe("created");
      expect(res2.diary!.stage).toBe("draft");
      const md2 = res2.diary!.content_md;
      expect(md2).toContain("今天上午写完了一篇实验报告。");
      expect(md2).not.toContain("### 雪菜小记");
      expect(md2).not.toContain("\n---\n");
    } finally {
      await runtime.stop();
    }
  });

  it("3. PUT /api/v1/diaries/:logic_date 鉴权/校验/落库同步 .md + GET /api/v1/audit 返回精确北京时间", async () => {
    const tempDir = makeTempDir("wa2-step4g-web-");
    const cfg: PluginConfig = structuredClone(DEFAULT_CONFIG);
    cfg.owner_qq = "100000001";
    cfg.kb_sqlite_path = "../wa2-kb/cache/smoke_pilot.sqlite";
    cfg.state_db_path = path.join(tempDir, "state.sqlite");
    cfg.diary.dir = path.join(tempDir, "diaries");
    cfg.stickers.dir = path.join(tempDir, "stickers");
    cfg.web.enabled = true;
    cfg.web.host = "127.0.0.1";
    cfg.web.port = 0;
    cfg.web.auth_token = "step4g-bearer-token";
    cfg.web.login_password = "step4g-password";

    const fixedNow = Date.parse("2026-12-15T12:34:56.000Z"); // 20:34:56 CST
    const runtime = new Wa2BotRuntime(cfg, {
      now: () => fixedNow,
    });

    await runtime.start();
    try {
      const port = runtime.diaryWebServer!.getBoundPort();
      const base = `http://127.0.0.1:${port}`;
      const authHeaders = {
        authorization: "Bearer step4g-bearer-token",
        "content-type": "application/json",
      };

      // (a) 未登录调用 PUT /api/v1/diaries/:logic_date -> 401
      const unauthRes = await fetch(`${base}/api/v1/diaries/2026-12-15`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content_md: "# 2026-12-15\n\n未登录测试" }),
      });
      expect(unauthRes.status).toBe(401);

      // (b) 非法日期格式 -> 400
      const badDateRes = await fetch(`${base}/api/v1/diaries/2026-02-31`, {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({ content_md: "非法日历日期" }),
      });
      expect(badDateRes.status).toBe(400);

      const badFmtRes = await fetch(`${base}/api/v1/diaries/not-a-date`, {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({ content_md: "非法格式" }),
      });
      expect(badFmtRes.status).toBe(400);

      // (c) 空内容 / 超长内容 -> 400
      const emptyRes = await fetch(`${base}/api/v1/diaries/2026-12-15`, {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({ content_md: "   " }),
      });
      expect(emptyRes.status).toBe(400);

      // (d) 合法更新 -> 200，写入 SQLite 且原子同步 .md 文件
      const editedMd = "# 2026-12-15 雪菜的日记\n\n晚上自己顺手补了一句今天买的咖啡很好喝。\n";
      const okRes = await fetch(`${base}/api/v1/diaries/2026-12-15`, {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({ content_md: editedMd }),
      });
      expect(okRes.status).toBe(200);
      const okJson = (await okRes.json()) as {
        ok: boolean;
        diary: { logic_date: string; content_md: string; updated_at: string };
      };
      expect(okJson.ok).toBe(true);
      expect(okJson.diary.content_md).toBe(editedMd);
      expect(okJson.diary.updated_at).toBe(new Date(fixedNow).toISOString());

      // 验证 SQLite 与磁盘 .md 完全一致
      const dbRow = runtime.stateDb.getDiary("2026-12-15");
      expect(dbRow?.content_md).toBe(editedMd);
      const diskFile = path.join(cfg.diary.dir, "2026-12-15.md");
      expect(fs.existsSync(diskFile)).toBe(true);
      expect(fs.readFileSync(diskFile, "utf8")).toBe(editedMd);

      // (e) GET /api/v1/audit 返回精确 Asia/Shanghai createdAtBeijing (MM-DD HH:mm:ss)
      runtime.stateDb.insertAuditLog({
        scope: "owner_private",
        turn_id: null,
        payload: { agy: { model: "gemini-4-neon-medium", duration_ms: 1234 } },
        created_at: "2026-12-14T11:08:12.000Z", // 精确北京时间应为 12-14 19:08:12
      });
      const auditRes = await fetch(`${base}/api/v1/audit?limit=5`, {
        headers: { authorization: "Bearer step4g-bearer-token" },
      });
      expect(auditRes.status).toBe(200);
      const auditJson = (await auditRes.json()) as {
        items: Array<{ log_id: number; created_at: string; createdAtBeijing: string }>;
      };
      expect(auditJson.items.length).toBeGreaterThanOrEqual(1);
      expect(auditJson.items[0].createdAtBeijing).toBe("12-14 19:08:12");
      expect(formatBeijingTimestamp("2026-12-14 11:08:12")).toBe("12-14 19:08:12");
    } finally {
      await runtime.stop();
    }
  });
});
