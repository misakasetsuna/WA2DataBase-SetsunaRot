import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { URL } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import type {
  IncomingMessage,
  MessageSegment,
  MessageTransport,
  OutgoingMessage,
  TransportStatus,
} from "./types.js";

export interface OneBotWsTransportOptions {
  host: string;
  port: number;
  path: string;
  bearerToken: string;
  tlsCertPath?: string;
  tlsKeyPath?: string;
  heartbeatIntervalMs?: number;   // 默认 15s
  statusProbeIntervalMs?: number; // 默认 60s（主动发 get_status 探测真实 QQ 在线态）
  offlineAlertMs?: number;        // 默认 5 分钟
  now?: () => number;
  onLog?: (level: "info" | "warn" | "error", msg: string) => void;
}

interface OneBotSegment {
  type: string;
  data?: Record<string, unknown>;
}

interface OneBotEventPayload {
  post_type?: string;
  meta_event_type?: string;
  self_id?: number | string;
  message_type?: "private" | "group";
  message_id?: number | string;
  user_id?: number | string;
  group_id?: number | string;
  time?: number;
  raw_message?: string;
  sender?: { nickname?: string; card?: string };
  message?: OneBotSegment[] | string;
  echo?: string;
  retcode?: number;
  status?: string | { online?: boolean | null; good?: boolean | null };
  data?: {
    message_id?: number | string;
    online?: boolean | null;
    good?: boolean | null;
  };
}

export function timingSafeTokenEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * 解析 OneBot v11 CQ 码字符串为统一 MessageSegment[]。
 */
export function parseCqCodeSegments(raw: string): MessageSegment[] {
  const segments: MessageSegment[] = [];
  const cqRe = /\[CQ:([a-zA-Z0-9_-]+)((?:,[^\]]*)?)\]/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = cqRe.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      const text = raw.slice(lastIndex, match.index);
      if (text) segments.push({ type: "text", text });
    }
    const cqType = match[1].toLowerCase();
    const paramsRaw = match[2] ?? "";
    const data: Record<string, string> = {};
    if (paramsRaw.startsWith(",")) {
      for (const pair of paramsRaw.slice(1).split(",")) {
        const eq = pair.indexOf("=");
        if (eq > 0) {
          const k = pair.slice(0, eq).trim();
          const v = pair
            .slice(eq + 1)
            .replace(/&#91;/g, "[")
            .replace(/&#93;/g, "]")
            .replace(/&#44;/g, ",")
            .replace(/&amp;/g, "&");
          data[k] = v;
        }
      }
    }

    if (cqType === "face") {
      segments.push({ type: "face", id: data.id ?? "" });
    } else if (cqType === "image") {
      segments.push({ type: "image", url: data.url, file: data.file });
    } else if (cqType === "mface") {
      segments.push({ type: "mface", url: data.url, summary: data.summary });
    } else if (cqType === "record") {
      segments.push({ type: "record", file: data.file, url: data.url });
    } else if (cqType === "reply") {
      segments.push({ type: "reply", id: data.id ?? "" });
    } else if (cqType === "at") {
      segments.push({ type: "at", qq: data.qq ?? "" });
    }

    lastIndex = cqRe.lastIndex;
  }

  if (lastIndex < raw.length) {
    const tail = raw.slice(lastIndex);
    if (tail) segments.push({ type: "text", text: tail });
  }

  return segments;
}

/**
 * OneBotWsTransport（Phase 3 完整反向 WSS 服务端）：
 * - 独立高位端口（默认 33180），代码层严禁绑定 443；
 * - 支持 TLS（加载 /opt/wa2-bot/tls/ 证书）与本地单测明文 WS；
 * - Authorization: Bearer <token> 与 ?access_token=<token> 常量时间鉴权（未授权返回 401）；
 * - 完整 OneBot v11 数组段与 CQ 码收发（text/face/image/mface/record/reply/at）；
 * - 15s ping/pong 心跳 + 断联 >5 分钟自动置位 edgeOfflineAlert，重连清零。
 */
export class OneBotWsTransport implements MessageTransport {
  private readonly options: OneBotWsTransportOptions;
  private readonly now: () => number;
  private readonly heartbeatIntervalMs: number;
  private readonly statusProbeIntervalMs: number;
  private offlineAlertMs: number;
  private readonly handlers = new Set<(msg: IncomingMessage) => void | Promise<void>>();
  private server: http.Server | https.Server | null = null;
  private wss: WebSocketServer | null = null;
  private readonly clients = new Set<WebSocket>();
  private running = false;
  private tlsEnabled = false;

  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private statusProbeTimer: ReturnType<typeof setInterval> | null = null;
  private offlineCheckTimer: ReturnType<typeof setInterval> | null = null;
  private lastHeartbeatAt: number | null = null;
  private disconnectedSince: number | null = null;
  private edgeOfflineAlert = false;
  private qqOnline: boolean | null = null;
  private qqGood: boolean | null = null;
  private qqOfflineAlert = false;
  private selfId: string | null = null;
  private readonly pendingEchoes = new Map<string, (msgId: string | undefined) => void>();
  private echoSeq = 0;

  constructor(options: OneBotWsTransportOptions) {
    if (Number(options.port) === 443) {
      throw new Error("OneBotWsTransport: binding port 443 is strictly forbidden");
    }
    this.options = options;
    this.now = options.now ?? (() => Date.now());
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 15_000;
    this.statusProbeIntervalMs = options.statusProbeIntervalMs ?? 60_000;
    this.offlineAlertMs = options.offlineAlertMs ?? 5 * 60 * 1000;
  }

  public onMessage(handler: (msg: IncomingMessage) => void | Promise<void>): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  public async sendMessage(msg: OutgoingMessage): Promise<string | void> {
    const client = this.clients.values().next().value as WebSocket | undefined;
    if (!client || client.readyState !== client.OPEN) {
      throw new Error("OneBotWsTransport: no active OneBot client connected");
    }

    const segments: OneBotSegment[] = [];
    if (msg.replyToMessageId) {
      segments.push({ type: "reply", data: { id: msg.replyToMessageId } });
    }
    if (msg.chatType === "group" && msg.atUserId) {
      segments.push({ type: "at", data: { qq: msg.atUserId } });
    }
    if (msg.stickerBase64) {
      const fileVal = msg.stickerBase64.startsWith("base64://")
        ? msg.stickerBase64
        : `base64://${msg.stickerBase64}`;
      segments.push({ type: "image", data: { file: fileVal } });
    } else if (msg.stickerFile) {
      let fileVal = `file://${msg.stickerFile}`;
      if (fs.existsSync(msg.stickerFile)) {
        const b64 = fs.readFileSync(msg.stickerFile).toString("base64");
        fileVal = `base64://${b64}`;
      }
      segments.push({ type: "image", data: { file: fileVal } });
    } else {
      if (msg.text) {
        segments.push({ type: "text", data: { text: msg.text } });
      }
      if (msg.faceId !== undefined) {
        segments.push({ type: "face", data: { id: String(msg.faceId) } });
      }
    }

    const action = msg.chatType === "group" ? "send_group_msg" : "send_private_msg";
    const params =
      msg.chatType === "group"
        ? { group_id: Number(msg.groupId), message: segments }
        : { user_id: Number(msg.userId), message: segments };

    this.echoSeq += 1;
    const echo = `echo_${this.now()}_${this.echoSeq}`;
    const waitMsgId = new Promise<string | undefined>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingEchoes.delete(echo);
        resolve(undefined);
      }, 1500);
      timer.unref?.();
      this.pendingEchoes.set(echo, (id) => {
        clearTimeout(timer);
        resolve(id);
      });
    });

    client.send(
      JSON.stringify({
        action,
        params,
        echo,
      }),
    );

    return waitMsgId;
  }

  public async start(): Promise<void> {
    if (this.running) return;
    if (Number(this.options.port) === 443) {
      throw new Error("OneBotWsTransport: binding port 443 is strictly forbidden");
    }

    const reqHandler: http.RequestListener = (_req, res) => {
      res.writeHead(426, { "content-type": "text/plain" });
      res.end("Upgrade Required");
    };

    if (this.options.tlsCertPath && this.options.tlsKeyPath) {
      const cert = fs.readFileSync(this.options.tlsCertPath);
      const key = fs.readFileSync(this.options.tlsKeyPath);
      this.server = https.createServer({ cert, key }, reqHandler);
      this.tlsEnabled = true;
    } else {
      this.server = http.createServer(reqHandler);
      this.tlsEnabled = false;
    }

    this.wss = new WebSocketServer({ noServer: true });

    this.server.on("upgrade", (req, socket, head) => {
      const parsedUrl = new URL(req.url ?? "/", "http://localhost");
      if (parsedUrl.pathname !== this.options.path) {
        socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
        socket.destroy();
        return;
      }

      if (this.options.bearerToken) {
        const provided = this.extractAuthToken(req, parsedUrl);
        if (!provided || !timingSafeTokenEqual(provided, this.options.bearerToken)) {
          socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
          socket.destroy();
          return;
        }
      }

      this.wss!.handleUpgrade(req, socket, head, (ws) => {
        this.wss!.emit("connection", ws, req);
      });
    });

    this.wss.on("connection", (ws) => {
      this.clients.add(ws);
      this.lastHeartbeatAt = this.now();
      this.disconnectedSince = null;
      if (this.edgeOfflineAlert) {
        this.edgeOfflineAlert = false;
        this.options.onLog?.("info", "OneBotWsTransport: edge client reconnected, offline alert cleared.");
      }

      ws.on("pong", () => {
        this.lastHeartbeatAt = this.now();
      });

      ws.on("close", () => {
        this.clients.delete(ws);
        if (this.clients.size === 0) {
          if (this.disconnectedSince === null) {
            this.disconnectedSince = this.now();
          }
          this.qqOnline = null;
          this.qqGood = null;
          this.qqOfflineAlert = false;
        }
      });

      ws.on("message", (data) => {
        try {
          const parsed = JSON.parse(data.toString("utf8")) as OneBotEventPayload;
          if (parsed.self_id !== undefined && parsed.self_id !== null) {
            this.selfId = String(parsed.self_id);
          }
          // 捕获 get_status 主动探测回包（probe_status_*）
          if (typeof parsed.echo === "string" && parsed.echo.startsWith("probe_status_")) {
            if (
              (typeof parsed.retcode === "number" && parsed.retcode !== 0) ||
              parsed.status === "failed"
            ) {
              this.updateQqOnlineState(false, false);
            } else if (parsed.data && typeof parsed.data === "object") {
              const online = typeof parsed.data.online === "boolean" ? parsed.data.online : null;
              const good = typeof parsed.data.good === "boolean" ? parsed.data.good : null;
              this.updateQqOnlineState(online, good);
            }
            return;
          }
          // 捕获动作回执中的 message_id（供群聊引用消息类型追踪）
          if (typeof parsed.echo === "string" && this.pendingEchoes.has(parsed.echo)) {
            const resolver = this.pendingEchoes.get(parsed.echo)!;
            this.pendingEchoes.delete(parsed.echo);
            const mid = parsed.data?.message_id;
            resolver(mid !== undefined && mid !== null ? String(mid) : undefined);
            return;
          }
          if (parsed.post_type === "meta_event" && parsed.meta_event_type === "heartbeat") {
            this.lastHeartbeatAt = this.now();
            if (parsed.status && typeof parsed.status === "object") {
              const online =
                typeof parsed.status.online === "boolean" ? parsed.status.online : this.qqOnline;
              const good =
                typeof parsed.status.good === "boolean" ? parsed.status.good : this.qqGood;
              this.updateQqOnlineState(online, good);
            }
            return;
          }
          if (parsed.post_type === "message" && parsed.message_type) {
            const unified = this.mapOneBotEvent(parsed);
            for (const handler of this.handlers) {
              void handler(unified);
            }
          }
        } catch {
          // Ignore malformed JSON frames
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(this.options.port, this.options.host, () => resolve());
    });

    this.running = true;
    this.disconnectedSince = this.now();

    this.heartbeatTimer = setInterval(() => {
      for (const client of this.clients) {
        if (client.readyState === client.OPEN) {
          client.ping();
        }
      }
    }, this.heartbeatIntervalMs);
    this.heartbeatTimer.unref?.();

    this.statusProbeTimer = setInterval(() => {
      this.probeStatus();
    }, this.statusProbeIntervalMs);
    this.statusProbeTimer.unref?.();

    const checkInterval = Math.min(this.offlineAlertMs, 10_000);
    this.offlineCheckTimer = setInterval(() => {
      this.evaluateOfflineAlert();
    }, Math.max(20, checkInterval));
    this.offlineCheckTimer.unref?.();
  }

  public setOfflineAlertMs(ms: number): void {
    if (Number.isFinite(ms) && ms >= 1000) {
      this.offlineAlertMs = ms;
    }
  }

  public evaluateOfflineAlert(currentMs = this.now()): boolean {
    if (this.clients.size > 0) {
      this.disconnectedSince = null;
      this.edgeOfflineAlert = false;
      return false;
    }
    if (this.disconnectedSince === null) {
      this.disconnectedSince = currentMs;
      return false;
    }
    if (!this.edgeOfflineAlert && currentMs - this.disconnectedSince > this.offlineAlertMs) {
      this.edgeOfflineAlert = true;
      this.options.onLog?.(
        "warn",
        `OneBotWsTransport: edge client disconnected for > ${this.offlineAlertMs}ms (edgeOfflineAlert=true)`,
      );
    }
    return this.edgeOfflineAlert;
  }

  public getBoundPort(): number {
    const addr = this.server?.address() as AddressInfo | null | undefined;
    return addr?.port ?? this.options.port;
  }

  public probeStatus(): void {
    for (const client of this.clients) {
      if (client.readyState === client.OPEN) {
        this.echoSeq += 1;
        const echo = `probe_status_${this.now()}_${this.echoSeq}`;
        client.send(
          JSON.stringify({
            action: "get_status",
            params: {},
            echo,
          }),
        );
      }
    }
  }

  private updateQqOnlineState(online: boolean | null, good: boolean | null): void {
    this.qqOnline = online;
    this.qqGood = good;
    if (this.clients.size === 0) {
      this.qqOfflineAlert = false;
      return;
    }
    if (online === false || good === false) {
      if (!this.qqOfflineAlert) {
        this.qqOfflineAlert = true;
        this.options.onLog?.(
          "warn",
          `OneBotWsTransport: WS connected but QQ offline (online=${String(online)}, good=${String(good)})`,
        );
      }
    } else if (online === true) {
      if (this.qqOfflineAlert) {
        this.qqOfflineAlert = false;
        this.options.onLog?.("info", "OneBotWsTransport: QQ online status recovered.");
      }
    }
  }

  public async stop(): Promise<void> {
    if (!this.running) return;
    this.running = false;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.statusProbeTimer) {
      clearInterval(this.statusProbeTimer);
      this.statusProbeTimer = null;
    }
    if (this.offlineCheckTimer) {
      clearInterval(this.offlineCheckTimer);
      this.offlineCheckTimer = null;
    }
    this.qqOnline = null;
    this.qqGood = null;
    this.qqOfflineAlert = false;
    for (const client of this.clients) {
      client.close();
    }
    this.clients.clear();
    if (this.wss) {
      const wss = this.wss;
      this.wss = null;
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    }
    if (this.server) {
      const srv = this.server;
      this.server = null;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }

  public getStatus(): TransportStatus {
    this.evaluateOfflineAlert();
    return {
      mode: "onebot_ws",
      running: this.running,
      connectedClients: this.clients.size,
      lastHeartbeatAt: this.lastHeartbeatAt ? new Date(this.lastHeartbeatAt).toISOString() : null,
      disconnectedSince: this.disconnectedSince
        ? new Date(this.disconnectedSince).toISOString()
        : null,
      edgeOfflineAlert: this.edgeOfflineAlert,
      qqOnline: this.qqOnline,
      qqGood: this.qqGood,
      qqOfflineAlert: this.qqOfflineAlert,
      details: {
        host: this.options.host,
        port: this.getBoundPort(),
        path: this.options.path,
        tlsEnabled: this.tlsEnabled,
        authRequired: Boolean(this.options.bearerToken),
      },
    };
  }

  private extractAuthToken(req: http.IncomingMessage, parsedUrl: URL): string | null {
    const authHeader = req.headers.authorization;
    if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
      return authHeader.slice(7).trim();
    }
    const qsToken = parsedUrl.searchParams.get("access_token");
    if (qsToken) return qsToken.trim();
    return null;
  }

  private mapOneBotEvent(ev: OneBotEventPayload): IncomingMessage {
    const segments: MessageSegment[] = [];
    if (Array.isArray(ev.message)) {
      for (const seg of ev.message) {
        const d = seg.data ?? {};
        if (seg.type === "text") {
          segments.push({ type: "text", text: String(d.text ?? "") });
        } else if (seg.type === "face") {
          segments.push({ type: "face", id: String(d.id ?? "") });
        } else if (seg.type === "image") {
          segments.push({
            type: "image",
            url: typeof d.url === "string" ? d.url : undefined,
            file: typeof d.file === "string" ? d.file : undefined,
          });
        } else if (seg.type === "mface") {
          segments.push({
            type: "mface",
            url: typeof d.url === "string" ? d.url : undefined,
            summary: typeof d.summary === "string" ? d.summary : undefined,
          });
        } else if (seg.type === "record") {
          segments.push({
            type: "record",
            file: typeof d.file === "string" ? d.file : undefined,
            url: typeof d.url === "string" ? d.url : undefined,
          });
        } else if (seg.type === "reply") {
          segments.push({ type: "reply", id: String(d.id ?? "") });
        } else if (seg.type === "at") {
          segments.push({ type: "at", qq: String(d.qq ?? "") });
        }
      }
    } else if (typeof ev.message === "string") {
      segments.push(...parseCqCodeSegments(ev.message));
    }

    const effectiveSelfId =
      ev.self_id !== undefined && ev.self_id !== null
        ? String(ev.self_id)
        : (this.selfId ?? undefined);
    let isMentionBot = false;
    let replyMessageId: string | undefined;
    for (const seg of segments) {
      if (seg.type === "at" && effectiveSelfId && seg.qq === effectiveSelfId) {
        isMentionBot = true;
      } else if (seg.type === "reply" && !replyMessageId && seg.id) {
        replyMessageId = seg.id;
      }
    }

    return {
      messageId: String(ev.message_id ?? `ob_${this.now()}`),
      chatType: ev.message_type === "group" ? "group" : "private",
      userId: String(ev.user_id ?? ""),
      groupId: ev.group_id !== undefined ? String(ev.group_id) : undefined,
      selfId: effectiveSelfId,
      isMentionBot,
      replyMessageId,
      nickname: ev.sender?.card || ev.sender?.nickname,
      segments,
      timestampMs: ev.time ? ev.time * 1000 : this.now(),
      rawText: ev.raw_message,
    };
  }
}
