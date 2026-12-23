import http from "node:http";
import type {
  IncomingMessage,
  MessageSegment,
  MessageTransport,
  OutgoingMessage,
  TransportStatus,
} from "./types.js";

export interface LocalMockTransportOptions {
  httpEnabled?: boolean;
  httpPort?: number;
  httpHost?: string;
}

/**
 * LocalMockTransport：本轮主力测试通道。
 * 提供可编程事件发射器 + 可选极简 HTTP 测试入口，零触碰真实 QQ。
 */
export class LocalMockTransport implements MessageTransport {
  private readonly handlers = new Set<(msg: IncomingMessage) => void | Promise<void>>();
  public readonly sentMessages: Array<OutgoingMessage & { messageId: string }> = [];
  private running = false;
  private server: http.Server | null = null;
  private readonly options: LocalMockTransportOptions;
  private seq = 0;
  private outSeq = 0;

  constructor(options: LocalMockTransportOptions = {}) {
    this.options = options;
  }

  public onMessage(handler: (msg: IncomingMessage) => void | Promise<void>): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  public async sendMessage(msg: OutgoingMessage): Promise<string> {
    this.outSeq += 1;
    const messageId = `mock_out_${this.outSeq}`;
    this.sentMessages.push({ ...msg, messageId });
    return messageId;
  }

  public async start(): Promise<void> {
    if (this.running) return;
    this.running = true;

    if (this.options.httpEnabled) {
      const host = this.options.httpHost ?? "127.0.0.1";
      const port = this.options.httpPort ?? 18790;
      this.server = http.createServer((req, res) => {
        if (req.method === "GET" && req.url === "/health") {
          res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: true, status: this.getStatus() }));
          return;
        }
        if (req.method === "POST" && req.url === "/mock/message") {
          const chunks: Buffer[] = [];
          req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
          req.on("end", async () => {
            try {
              const raw = Buffer.concat(chunks).toString("utf8");
              const body = JSON.parse(raw) as Partial<IncomingMessage> & { text?: string };
              const msg = this.normalizeIncoming(body);
              await this.emitMessage(msg);
              res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
              res.end(JSON.stringify({ ok: true, messageId: msg.messageId }));
            } catch (err) {
              res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
              res.end(
                JSON.stringify({
                  ok: false,
                  error: err instanceof Error ? err.message : String(err),
                }),
              );
            }
          });
          return;
        }
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "Not Found" }));
      });

      await new Promise<void>((resolve, reject) => {
        this.server!.once("error", reject);
        this.server!.listen(port, host, () => resolve());
      });
    }
  }

  public async stop(): Promise<void> {
    if (!this.running) return;
    this.running = false;
    if (this.server) {
      const srv = this.server;
      this.server = null;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }

  public getStatus(): TransportStatus {
    return {
      mode: "local_mock",
      running: this.running,
      connectedClients: this.running ? 1 : 0,
      details: {
        httpEnabled: Boolean(this.options.httpEnabled),
        httpPort: this.options.httpPort ?? null,
        sentCount: this.sentMessages.length,
      },
    };
  }

  public async emitMessage(msg: IncomingMessage): Promise<void> {
    if (!this.running) {
      throw new Error("LocalMockTransport is not started");
    }
    for (const handler of this.handlers) {
      await handler(msg);
    }
  }

  public async emitText(
    userId: string,
    text: string,
    opts?: {
      chatType?: "private" | "group";
      groupId?: string;
      selfId?: string;
      isMentionBot?: boolean;
      replyMessageId?: string;
      nickname?: string;
      timestampMs?: number;
    },
  ): Promise<IncomingMessage> {
    const msg = this.normalizeIncoming({
      chatType: opts?.chatType ?? "private",
      userId,
      groupId: opts?.groupId,
      selfId: opts?.selfId,
      isMentionBot: opts?.isMentionBot,
      replyMessageId: opts?.replyMessageId,
      nickname: opts?.nickname,
      timestampMs: opts?.timestampMs,
      segments: [{ type: "text", text }],
      rawText: text,
    });
    await this.emitMessage(msg);
    return msg;
  }

  public async emitSegments(
    userId: string,
    segments: MessageSegment[],
    opts?: { chatType?: "private" | "group"; groupId?: string; nickname?: string; timestampMs?: number },
  ): Promise<IncomingMessage> {
    const msg = this.normalizeIncoming({
      chatType: opts?.chatType ?? "private",
      userId,
      groupId: opts?.groupId,
      nickname: opts?.nickname,
      timestampMs: opts?.timestampMs,
      segments,
    });
    await this.emitMessage(msg);
    return msg;
  }

  private normalizeIncoming(
    input: Partial<IncomingMessage> & { text?: string },
  ): IncomingMessage {
    this.seq += 1;
    const segments: MessageSegment[] =
      Array.isArray(input.segments) && input.segments.length > 0
        ? input.segments
        : typeof input.text === "string"
          ? [{ type: "text", text: input.text }]
          : [];
    return {
      messageId: input.messageId ?? `mock_${Date.now()}_${this.seq}`,
      chatType: input.chatType ?? "private",
      userId: String(input.userId ?? ""),
      groupId: input.groupId !== undefined ? String(input.groupId) : undefined,
      selfId: input.selfId !== undefined ? String(input.selfId) : undefined,
      isMentionBot: input.isMentionBot,
      replyMessageId: input.replyMessageId,
      nickname: input.nickname,
      segments,
      timestampMs: input.timestampMs ?? Date.now(),
      rawText: input.rawText ?? input.text,
    };
  }
}
