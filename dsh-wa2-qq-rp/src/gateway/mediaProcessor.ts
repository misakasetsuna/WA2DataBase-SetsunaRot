import crypto from "node:crypto";
import type { PromptTraceInput, StateDb } from "../db/stateDb.js";
import type { IncomingMessage, ProcessedMessage } from "../types.js";
import { formatQqFace } from "./qqFaces.js";

export interface VisionInput {
  md5: string;
  url?: string;
  file?: string;
  data?: Buffer;
  summary?: string;
  isMface?: boolean;
}

export interface VisionClient {
  describeImage(input: VisionInput): Promise<string>;
}

export interface OpenAiCompatVisionOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  downloadTimeoutMs?: number; // 默认 8s
  apiTimeoutMs?: number;      // 默认 15s
  fetchImpl?: typeof fetch;
  onPromptTrace?: (trace: PromptTraceInput) => void;
  getConfig?: () => {
    baseUrl: string;
    apiKey: string;
    model: string;
    apiTimeoutMs?: number;
  };
}

export const VISION_PROMPT =
  "请用 30-80 字的客观简洁中文描述这张图片：说明画面主体、场景氛围，如果是表情包或截图请准确转述图上的文字。不要过度脑补，直接输出描述文本。";

/**
 * 生产默认多模态识图客户端（OpenAI 兼容接口，支持硅基流动 Qwen-VL 等）：
 * - 优先使用 input.data (Buffer)；若仅有 input.url 则由本机 fetch 下载（8s 超时）转 data URL，
 *   彻底规避外部视觉 API 无法直连 QQ 图片防盗链的问题。
 */
export class OpenAiCompatVisionClient implements VisionClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly downloadTimeoutMs: number;
  private readonly apiTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly onPromptTrace?: (trace: PromptTraceInput) => void;
  private readonly getConfig?: OpenAiCompatVisionOptions["getConfig"];

  constructor(options: OpenAiCompatVisionOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.apiKey = options.apiKey;
    this.model = options.model;
    this.downloadTimeoutMs = options.downloadTimeoutMs ?? 8_000;
    this.apiTimeoutMs = options.apiTimeoutMs ?? 15_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.onPromptTrace = options.onPromptTrace;
    this.getConfig = options.getConfig;
  }

  private emitTrace(trace: PromptTraceInput): void {
    if (!this.onPromptTrace) return;
    try {
      this.onPromptTrace(trace);
    } catch {
      // ignore
    }
  }

  public async describeImage(input: VisionInput): Promise<string> {
    const t0 = performance.now();
    const live = this.getConfig
      ? this.getConfig()
      : {
          baseUrl: this.baseUrl,
          apiKey: this.apiKey,
          model: this.model,
          apiTimeoutMs: this.apiTimeoutMs,
        };
    if (!live.apiKey.trim()) {
      throw new Error("OpenAiCompatVisionClient: Vision API key missing");
    }

    let imgBuf: Buffer | null = input.data && input.data.byteLength > 0 ? input.data : null;
    let mime = "image/jpeg";

    if (imgBuf) {
      mime = this.detectMimeFromBytes(imgBuf);
    } else if (input.url && /^https?:\/\//i.test(input.url)) {
      const downloaded = await this.downloadImage(input.url);
      imgBuf = downloaded.buffer;
      mime = downloaded.mime;
    }

    if (!imgBuf || imgBuf.byteLength === 0) {
      throw new Error("OpenAiCompatVisionClient: no image bytes available");
    }

    const kb = Math.max(1, Math.round(imgBuf.byteLength / 1024));
    // 严禁把原始 Base64 图片字节写进追踪表，仅记录文本提示词与图片元信息
    const safeLoggedPrompt = `${VISION_PROMPT}\n\n[附带图片: ${mime}, ${kb} KB]`;

    const dataUrl = `data:${mime};base64,${imgBuf.toString("base64")}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), live.apiTimeoutMs ?? this.apiTimeoutMs);
    try {
      const res = await this.fetchImpl(`${live.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${live.apiKey.trim()}`,
        },
        body: JSON.stringify({
          model: live.model,
          max_tokens: 180,
          temperature: 0.2,
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: VISION_PROMPT },
                { type: "image_url", image_url: { url: dataUrl } },
              ],
            },
          ],
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new Error(`Vision API HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const caption = data.choices?.[0]?.message?.content?.trim() ?? "";
      this.emitTrace({
        channel: "vision",
        task_type: "vision_caption",
        model: live.model,
        system_prompt: "",
        user_prompt: safeLoggedPrompt,
        response_text: caption,
        duration_ms: Math.round(performance.now() - t0),
        ok: true,
      });
      return caption;
    } catch (err) {
      this.emitTrace({
        channel: "vision",
        task_type: "vision_caption",
        model: live.model,
        system_prompt: "",
        user_prompt: safeLoggedPrompt,
        duration_ms: Math.round(performance.now() - t0),
        ok: false,
        error_text: err instanceof Error ? err.message : String(err),
      });
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  private async downloadImage(url: string): Promise<{ buffer: Buffer; mime: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.downloadTimeoutMs);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) {
        throw new Error(`Image download HTTP ${res.status}`);
      }
      const arrBuf = await res.arrayBuffer();
      const buffer = Buffer.from(arrBuf);
      const ct = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
      const mime = ct.startsWith("image/") ? ct : this.detectMimeFromBytes(buffer);
      return { buffer, mime };
    } finally {
      clearTimeout(timer);
    }
  }

  private detectMimeFromBytes(buf: Buffer): string {
    if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return "image/png";
    }
    if (buf.length >= 3 && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) {
      return "image/gif";
    }
    if (buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
      return "image/webp";
    }
    return "image/jpeg";
  }
}

export interface MediaProcessorOptions {
  stateDb: StateDb;
  visionClient?: VisionClient;
  visionEnabled?: boolean;
  timeoutMs?: number;
  fallbackCaption?: string;
}

function computeImageMd5(input: {
  md5?: string;
  data?: Buffer;
  url?: string;
  file?: string;
  summary?: string;
}): string {
  if (input.md5 && input.md5.trim() !== "") {
    return input.md5.trim().toLowerCase();
  }
  const hash = crypto.createHash("md5");
  if (input.data && input.data.byteLength > 0) {
    hash.update(input.data);
  } else {
    hash.update(`${input.url ?? ""}|${input.file ?? ""}|${input.summary ?? ""}`);
  }
  return hash.digest("hex");
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Vision timeout after ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * 富媒体与表情预处理：
 * - QQ 系统小黄脸（face）本地秒转 `[表情:xxx]`
 * - 图片/表情包（image/mface）按 MD5 查 image_caption_cache，未命中调可插拔 VisionClient，超时/失败降级
 * - 语音（record）标记 isVoice = true，不做 ASR，交下游自然婉拒
 */
export class MediaProcessor {
  private readonly stateDb: StateDb;
  private readonly visionClient?: VisionClient;
  private visionEnabled: boolean;
  private timeoutMs: number;
  private readonly fallbackCaption: string;

  constructor(options: MediaProcessorOptions) {
    this.stateDb = options.stateDb;
    this.visionClient = options.visionClient;
    this.visionEnabled = options.visionEnabled ?? true;
    this.timeoutMs = options.timeoutMs ?? 10000;
    this.fallbackCaption = options.fallbackCaption ?? "[发了一张图片，暂未加载出来]";
  }

  public setVisionEnabled(enabled: boolean): void {
    this.visionEnabled = enabled;
  }

  public setTimeoutMs(timeoutMs: number): void {
    if (Number.isFinite(timeoutMs) && timeoutMs >= 1000) {
      this.timeoutMs = Math.round(timeoutMs);
    }
  }

  public async process(msg: IncomingMessage): Promise<ProcessedMessage> {
    const parts: string[] = [];
    let hasMedia = false;
    let isVoice = false;
    const imageCaptions: Array<{ md5: string; caption: string; fromCache: boolean }> = [];

    for (const seg of msg.segments) {
      if (seg.type === "text") {
        if (seg.text) parts.push(seg.text);
      } else if (seg.type === "face") {
        parts.push(formatQqFace(seg.id));
      } else if (seg.type === "record") {
        hasMedia = true;
        isVoice = true;
        parts.push("[发送了一条语音消息]");
      } else if (seg.type === "image" || seg.type === "mface") {
        hasMedia = true;
        const md5 = computeImageMd5({
          md5: seg.md5,
          data: seg.data,
          url: seg.url,
          file: seg.file,
          summary: seg.type === "mface" ? seg.summary : undefined,
        });

        const cached = this.stateDb.getImageCaption(md5);
        if (cached) {
          imageCaptions.push({ md5, caption: cached.caption, fromCache: true });
          parts.push(`[图片:${cached.caption}]`);
          continue;
        }

        const caption = await this.describeWithFallback({
          md5,
          url: seg.url,
          file: seg.file,
          data: seg.data,
          summary: seg.type === "mface" ? seg.summary : undefined,
          isMface: seg.type === "mface",
        });

        if (caption.ok) {
          this.stateDb.setImageCaption(md5, caption.text);
          imageCaptions.push({ md5, caption: caption.text, fromCache: false });
          parts.push(`[图片:${caption.text}]`);
        } else {
          // 降级文案不写入缓存，避免污染后续重试
          imageCaptions.push({ md5, caption: this.fallbackCaption, fromCache: false });
          parts.push(this.fallbackCaption);
        }
      }
    }

    return {
      original: msg,
      text: parts.join("").trim(),
      hasMedia,
      isVoice,
      imageCaptions,
    };
  }

  private async describeWithFallback(
    input: VisionInput,
  ): Promise<{ ok: boolean; text: string }> {
    if (!this.visionEnabled || !this.visionClient) {
      return { ok: false, text: this.fallbackCaption };
    }
    try {
      const raw = await withTimeout(
        this.visionClient.describeImage(input),
        this.timeoutMs,
      );
      const cleaned = raw.replace(/\s+/g, " ").trim();
      if (!cleaned) {
        return { ok: false, text: this.fallbackCaption };
      }
      // 约束 30-80 字客观描述的上限保护（超长适度截断）
      const bounded = cleaned.length > 100 ? cleaned.slice(0, 100) : cleaned;
      return { ok: true, text: bounded };
    } catch {
      return { ok: false, text: this.fallbackCaption };
    }
  }
}
