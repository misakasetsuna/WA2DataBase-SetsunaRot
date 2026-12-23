import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { StateDb } from "../src/db/stateDb.js";
import { AgyClient } from "../src/llm/agyClient.js";
import { StickySlotManager } from "../src/pipeline/stickyAndNightmare.js";
import { LocalMockTransport } from "../src/transport/localMockTransport.js";
import { OneBotWsTransport, parseCqCodeSegments } from "../src/transport/oneBotWsTransport.js";
import { DiaryWebServer } from "../src/web/diaryServer.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Phase 3 本地验收：OneBot 反向 WSS、日记网页与 REST API、部署脚本静态安全扫描", () => {
  it("1. 反向 WSS：禁止 443、错 Token 返回 401、正确 Bearer 建连收发闭环、断联超阈值告警与重连清零", async () => {
    // 严禁绑定 443 端口
    expect(
      () =>
        new OneBotWsTransport({
          host: "127.0.0.1",
          port: 443,
          path: "/onebot/v11/ws",
          bearerToken: "secret",
        }),
    ).toThrow(/443/);

    let currentMs = Date.parse("2026-12-13T15:00:00.000Z");
    const transport = new OneBotWsTransport({
      host: "127.0.0.1",
      port: 0, // 由 OS 分配本地临时端口
      path: "/onebot/v11/ws",
      bearerToken: "super-secret-onebot-token",
      heartbeatIntervalMs: 60_000,
      offlineAlertMs: 100, // 短阈值便于单测
      now: () => currentMs,
    });

    const receivedTexts: string[] = [];
    transport.onMessage(async (msg) => {
      const txt = msg.segments
        .filter((s): s is { type: "text"; text: string } => s.type === "text")
        .map((s) => s.text)
        .join("");
      receivedTexts.push(txt);
      await transport.sendMessage({
        chatType: "private",
        userId: msg.userId,
        text: `echo:${txt}`,
        faceId: 14,
      });
    });

    await transport.start();
    const port = transport.getBoundPort();
    const wsUrl = `ws://127.0.0.1:${port}/onebot/v11/ws`;

    try {
      // 1) 错误 Token 必须返回 401 拒绝
      const badStatus = await new Promise<number>((resolve) => {
        const badWs = new WebSocket(wsUrl, {
          headers: { authorization: "Bearer wrong-token" },
        });
        badWs.on("unexpected-response", (_req, res) => {
          resolve(res.statusCode ?? 0);
          badWs.terminate();
        });
        badWs.on("error", () => {});
      });
      expect(badStatus).toBe(401);

      // 2) 正确 Bearer Token 建连成功并完成 OneBot 私聊收发闭环
      const ws = new WebSocket(wsUrl, {
        headers: { authorization: "Bearer super-secret-onebot-token" },
      });
      await new Promise<void>((resolve, reject) => {
        ws.once("open", () => resolve());
        ws.once("error", reject);
      });

      expect(transport.getStatus().connectedClients).toBe(1);
      expect(transport.getStatus().edgeOfflineAlert).toBe(false);

      const outboundPromise = new Promise<Record<string, unknown>>((resolve) => {
        ws.once("message", (raw) => resolve(JSON.parse(raw.toString("utf8")) as Record<string, unknown>));
      });

      // 发送 OneBot v11 私聊事件（含 CQ 码）
      ws.send(
        JSON.stringify({
          post_type: "message",
          message_type: "private",
          message_id: 101,
          user_id: 100000001,
          time: Math.floor(currentMs / 1000),
          message: "雪菜你好[CQ:face,id=14]",
        }),
      );

      const outbound = await outboundPromise;
      expect(receivedTexts).toEqual(["雪菜你好"]);
      expect(outbound.action).toBe("send_private_msg");
      const params = outbound.params as { user_id: number; message: Array<{ type: string }> };
      expect(params.user_id).toBe(100000001);
      expect(params.message.some((s) => s.type === "text")).toBe(true);
      expect(params.message.some((s) => s.type === "face")).toBe(true);

      // 验证 CQ 码解析覆盖 reply / at / image
      const parsedCq = parseCqCodeSegments("[CQ:reply,id=99][CQ:at,qq=123]你好[CQ:image,url=https://a/b.png]");
      expect(parsedCq.map((s) => s.type)).toEqual(["reply", "at", "text", "image"]);

      // 3) 模拟断联超过阈值 -> 置位 edgeOfflineAlert = true
      await new Promise<void>((resolve) => {
        ws.once("close", () => resolve());
        ws.close();
      });
      await new Promise((r) => setTimeout(r, 30)); // 等待服务端 close 回调清零连接计数
      currentMs += 500; // > offlineAlertMs (100ms)
      expect(transport.evaluateOfflineAlert(currentMs)).toBe(true);
      expect(transport.getStatus().edgeOfflineAlert).toBe(true);

      // 4) 重连（兼容 ?access_token=）-> 自动清零 edgeOfflineAlert
      const ws2 = new WebSocket(`${wsUrl}?access_token=super-secret-onebot-token`);
      await new Promise<void>((resolve, reject) => {
        ws2.once("open", () => resolve());
        ws2.once("error", reject);
      });
      expect(transport.getStatus().connectedClients).toBe(1);
      expect(transport.getStatus().edgeOfflineAlert).toBe(false);

      await new Promise<void>((resolve) => {
        ws2.once("close", () => resolve());
        ws2.close();
      });
    } finally {
      await transport.stop();
    }
  });

  it("2. 日记网页与 REST API：禁 443、零匿名 401、5 次错口令 429 锁定、Cookie/Bearer 全接口与 ZIP 导出", async () => {
    const tempDir = makeTempDir("wa2-web-test-");
    const stateDb = new StateDb(path.join(tempDir, "wa2_state.sqlite"));
    const transport = new LocalMockTransport();
    await transport.start();
    const agyClient = new AgyClient({
      mode: "mock",
      model: "gemini-4-neon-medium",
      emptyCwd: path.join(tempDir, "empty"),
      stateDb,
    });
    const stickyManager = new StickySlotManager({ stateDb });

    // 预置日记、事件卡与模拟热备归档文件
    stateDb.upsertDiary({
      logic_date: "2026-12-13",
      title: "2026-12-13 雪菜的日记",
      mood_tag: "温暖",
      has_nightmare: false,
      content_md: "# 2026-12-13 雪菜的日记\n\n今天下雪了，和他聊了很久。\n\n## 【深夜补记】\n\n睡前又多聊了十分钟。\n",
      append_count: 1,
    });
    stateDb.insertMemoryCard({
      logic_date: "2026-12-13",
      summary: "一起聊了冬天的第一场雪与热咖啡。",
      tags: ["冬日"],
      importance: 80,
    });
    const backupFile = path.join(tempDir, "wa2_memory_latest.tar.gz");
    fs.writeFileSync(backupFile, Buffer.from("FAKE_GZIP_ARCHIVE_CONTENT"));

    // 严禁绑定 443 端口
    expect(
      () =>
        new DiaryWebServer({
          host: "127.0.0.1",
          port: 443,
          authToken: "tok",
          loginPassword: "pwd",
          backupLatestPath: backupFile,
          stateDb,
          transport,
          agyClient,
          stickyManager,
        }),
    ).toThrow(/443/);

    let currentMs = Date.parse("2026-12-13T15:10:00.000Z");
    const server = new DiaryWebServer({
      host: "127.0.0.1",
      port: 0,
      authToken: "api-bearer-token-2026",
      loginPassword: "setsuna-secret-pass",
      backupLatestPath: backupFile,
      maxFailedAttempts: 5,
      lockoutMs: 15 * 60 * 1000,
      stateDb,
      transport,
      agyClient,
      stickyManager,
      now: () => currentMs,
    });

    await server.start();
    const base = `http://127.0.0.1:${server.getBoundPort()}`;

    try {
      // 1) 首页 HTML 正常返回
      const homeRes = await fetch(`${base}/`);
      expect(homeRes.status).toBe(200);
      const html = await homeRes.text();
      expect(html).toContain("雪菜的日记");

      // 2) 未鉴权访问全部 5 个 /api/v1/* 接口均返回 401
      for (const ep of [
        "/api/v1/health",
        "/api/v1/diaries?month=2026-12",
        "/api/v1/diaries/2026-12-13",
        "/api/v1/diaries/export?format=zip",
        "/api/v1/backup/latest",
      ]) {
        const res = await fetch(`${base}${ep}`);
        expect(res.status).toBe(401);
      }

      // 3) 连续 5 次错口令 -> 第 5 次锁定返回 429，且后续 15 分钟内拒绝
      for (let i = 1; i <= 4; i += 1) {
        const bad = await fetch(`${base}/api/v1/auth/login`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ password: `wrong_${i}` }),
        });
        expect(bad.status).toBe(401);
      }
      const fifth = await fetch(`${base}/api/v1/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "wrong_5" }),
      });
      expect(fifth.status).toBe(429);

      // 锁定期间即使正确口令也返回 429
      const lockedTry = await fetch(`${base}/api/v1/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "setsuna-secret-pass" }),
      });
      expect(lockedTry.status).toBe(429);

      // 15 分钟后自动解锁，正确登录签发 HttpOnly; Secure; SameSite=Strict Cookie
      currentMs += 15 * 60 * 1000 + 1000;
      const loginOk = await fetch(`${base}/api/v1/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "setsuna-secret-pass" }),
      });
      expect(loginOk.status).toBe(200);
      const setCookie = loginOk.headers.get("set-cookie") ?? "";
      expect(setCookie).toContain("HttpOnly");
      expect(setCookie).toContain("Secure");
      expect(setCookie).toContain("SameSite=Strict");
      const cookiePair = setCookie.split(";")[0];

      // 4) 使用 Cookie 访问全部 5 个 REST 接口
      const healthRes = await fetch(`${base}/api/v1/health`, { headers: { cookie: cookiePair } });
      expect(healthRes.status).toBe(200);
      const healthJson = (await healthRes.json()) as { ok: boolean; memory: { rssMb: number } };
      expect(healthJson.ok).toBe(true);
      expect(healthJson.memory.rssMb).toBeGreaterThan(0);

      const listRes = await fetch(`${base}/api/v1/diaries?month=2026-12`, {
        headers: { cookie: cookiePair },
      });
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as { items: Array<{ logic_date: string }> };
      expect(listJson.items).toHaveLength(1);
      expect(listJson.items[0].logic_date).toBe("2026-12-13");

      const detailRes = await fetch(`${base}/api/v1/diaries/2026-12-13`, {
        headers: { authorization: "Bearer api-bearer-token-2026" },
      });
      expect(detailRes.status).toBe(200);
      const detailJson = (await detailRes.json()) as {
        diary: { content_md: string };
        memory_cards: Array<{ summary: string }>;
      };
      expect(detailJson.diary.content_md).toContain("【深夜补记】");
      expect(detailJson.memory_cards).toHaveLength(1);

      // 5) 验证 .zip 导出含合法 PKZIP 头与 .md 文件内容，以及单篇 .md 下载
      const zipRes = await fetch(`${base}/api/v1/diaries/export?format=zip`, {
        headers: { authorization: "Bearer api-bearer-token-2026" },
      });
      expect(zipRes.status).toBe(200);
      const zipBuf = Buffer.from(await zipRes.arrayBuffer());
      expect(zipBuf.subarray(0, 4).toString("hex")).toBe("504b0304"); // PK\x03\x04
      expect(zipBuf.toString("utf8")).toContain("2026-12-13.md");
      expect(zipBuf.toString("utf8")).toContain("今天下雪了");

      const mdRes = await fetch(`${base}/api/v1/diaries/export?date=2026-12-13&format=md`, {
        headers: { cookie: cookiePair },
      });
      expect(mdRes.status).toBe(200);
      expect(await mdRes.text()).toContain("雪菜的日记");

      // 6) 验证 /api/v1/backup/latest 流式下载
      const bakRes = await fetch(`${base}/api/v1/backup/latest`, {
        headers: { authorization: "Bearer api-bearer-token-2026" },
      });
      expect(bakRes.status).toBe(200);
      expect(await bakRes.text()).toBe("FAKE_GZIP_ARCHIVE_CONTENT");
    } finally {
      await server.stop();
      await transport.stop();
      stateDb.close();
    }
  });

  it("3. 部署脚本静态安全扫描：文件齐全、零触碰 443、强制 .backup + integrity_check（禁直接 cp 活跃库）", () => {
    const deployDir = path.resolve(process.cwd(), "deploy");
    const expectedFiles = [
      "wa2-dsh-bot.service",
      "backup_wa2_state.sh",
      "wa2-backup.service",
      "wa2-backup.timer",
      "pull_backup_windows.ps1",
      "pack_migration.sh",
      "restore_migration.sh",
      "gen_self_signed_tls.sh",
    ];

    for (const file of expectedFiles) {
      const fullPath = path.join(deployDir, file);
      expect(fs.existsSync(fullPath), `missing deploy/${file}`).toBe(true);
      const content = fs.readFileSync(fullPath, "utf8");
      // 严禁出现绑定/监听/放行/修改 443 端口的指令
      expect(content).not.toMatch(/(?:listen|port|ufw|iptables|bind|--dport)\s*[:=]?\s*443\b/i);
    }

    const backupSh = fs.readFileSync(path.join(deployDir, "backup_wa2_state.sh"), "utf8");
    expect(backupSh).toContain(".backup");
    expect(backupSh).toContain("PRAGMA integrity_check");
    expect(backupSh).not.toMatch(/\bcp\b[^\n]*wa2_state\.sqlite/);

    const packSh = fs.readFileSync(path.join(deployDir, "pack_migration.sh"), "utf8");
    expect(packSh).toContain(".backup");
    expect(packSh).toContain("PRAGMA integrity_check");
    expect(packSh).toContain("antigravity-oauth-token");
    expect(packSh).toContain("openssl enc -aes-256-cbc");

    const restoreSh = fs.readFileSync(path.join(deployDir, "restore_migration.sh"), "utf8");
    expect(restoreSh).toContain("sha256sum -c");
    expect(restoreSh).toContain("chmod 0600");
    expect(restoreSh).toContain("chmod 0444");

    const timerUnit = fs.readFileSync(path.join(deployDir, "wa2-backup.timer"), "utf8");
    expect(timerUnit).toContain("OnCalendar=*-*-* 20:30:00 UTC");

    const svcUnit = fs.readFileSync(path.join(deployDir, "wa2-dsh-bot.service"), "utf8");
    expect(svcUnit).toContain("MemoryMax=800M");
    expect(svcUnit).toContain("/opt/wa2-bot/plugin/dist/standalone.js");
    expect(svcUnit).toContain("Environment=HOME=/root");
    expect(svcUnit).toContain("Environment=PATH=/usr/local/bin:/usr/bin:/bin");
  });

  it("4. OneBot 真实 QQ 在线态探测：心跳 status 与主动 get_status 回包准确触发 qqOfflineAlert 并透出 /api/v1/health", async () => {
    const tempDir = makeTempDir("wa2-qq-probe-");
    const stateDb = new StateDb(path.join(tempDir, "state.sqlite"));
    const agyClient = new AgyClient({
      mode: "mock",
      model: "gemini-4-neon-medium",
      emptyCwd: path.join(tempDir, "empty"),
      stateDb,
    });
    const stickyManager = new StickySlotManager({ stateDb });
    const transport = new OneBotWsTransport({
      host: "127.0.0.1",
      port: 0,
      path: "/onebot/v11/ws",
      bearerToken: "probe-token",
      heartbeatIntervalMs: 60_000,
      statusProbeIntervalMs: 80, // 短间隔验证定时主动发送 get_status
      offlineAlertMs: 60_000,
    });
    const server = new DiaryWebServer({
      host: "127.0.0.1",
      port: 0,
      authToken: "health-bearer",
      loginPassword: "pwd",
      backupLatestPath: path.join(tempDir, "none.tar.gz"),
      stateDb,
      transport,
      agyClient,
      stickyManager,
    });

    await transport.start();
    await server.start();
    const wsUrl = `ws://127.0.0.1:${transport.getBoundPort()}/onebot/v11/ws`;
    const healthUrl = `http://127.0.0.1:${server.getBoundPort()}/api/v1/health`;
    const authHeaders = { authorization: "Bearer health-bearer" };

    const fetchHealthTransport = async () => {
      const res = await fetch(healthUrl, { headers: authHeaders });
      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        transport: {
          connectedClients: number;
          qqOnline: boolean | null;
          qqGood: boolean | null;
          qqOfflineAlert: boolean;
        };
      };
      return data.transport;
    };

    try {
      const ws = new WebSocket(wsUrl, {
        headers: { authorization: "Bearer probe-token" },
      });
      await new Promise<void>((resolve, reject) => {
        ws.once("open", () => resolve());
        ws.once("error", reject);
      });

      // 1) 心跳事件上报 online=false, good=false -> qqOfflineAlert=true 并透出 /api/v1/health
      ws.send(
        JSON.stringify({
          post_type: "meta_event",
          meta_event_type: "heartbeat",
          status: { online: false, good: false },
        }),
      );
      await new Promise((r) => setTimeout(r, 25));
      const h1 = await fetchHealthTransport();
      expect(h1.connectedClients).toBe(1);
      expect(h1.qqOnline).toBe(false);
      expect(h1.qqGood).toBe(false);
      expect(h1.qqOfflineAlert).toBe(true);

      // 2) 定时主动发送 get_status -> 回包 online=true, good=true 恢复清零
      const probeReq1 = await new Promise<{ action: string; echo: string }>((resolve) => {
        ws.once("message", (raw) => resolve(JSON.parse(raw.toString("utf8")) as { action: string; echo: string }));
      });
      expect(probeReq1.action).toBe("get_status");
      expect(probeReq1.echo).toMatch(/^probe_status_/);

      ws.send(
        JSON.stringify({
          status: "ok",
          retcode: 0,
          data: { online: true, good: true },
          echo: probeReq1.echo,
        }),
      );
      await new Promise((r) => setTimeout(r, 25));
      const h2 = await fetchHealthTransport();
      expect(h2.qqOnline).toBe(true);
      expect(h2.qqGood).toBe(true);
      expect(h2.qqOfflineAlert).toBe(false);

      // 3) get_status 回包 failed / retcode !== 0 -> 视为 qqOnline=false, qqOfflineAlert=true
      const probeReq2 = await new Promise<{ action: string; echo: string }>((resolve) => {
        ws.once("message", (raw) => resolve(JSON.parse(raw.toString("utf8")) as { action: string; echo: string }));
      });
      ws.send(
        JSON.stringify({
          status: "failed",
          retcode: 10002,
          data: null,
          echo: probeReq2.echo,
        }),
      );
      await new Promise((r) => setTimeout(r, 25));
      const h3 = await fetchHealthTransport();
      expect(h3.qqOnline).toBe(false);
      expect(h3.qqOfflineAlert).toBe(true);

      // 4) WS 断开后重置 qqOnline = null
      await new Promise<void>((resolve) => {
        ws.once("close", () => resolve());
        ws.close();
      });
      await new Promise((r) => setTimeout(r, 30));
      const h4 = await fetchHealthTransport();
      expect(h4.connectedClients).toBe(0);
      expect(h4.qqOnline).toBeNull();
      expect(h4.qqOfflineAlert).toBe(false);
    } finally {
      await server.stop();
      await transport.stop();
      stateDb.close();
    }
  });
});
