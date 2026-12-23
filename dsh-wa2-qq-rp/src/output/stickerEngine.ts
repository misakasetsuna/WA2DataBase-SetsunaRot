import fs from "node:fs";
import path from "node:path";

/**
 * 内置 20 个契合小木曾雪菜气质的 QQ 原生小黄脸白名单。
 */
export const SETSUNA_QQ_FACE_WHITELIST: ReadonlyArray<{ id: number; label: string; moods: string[] }> = [
  { id: 14, label: "微笑", moods: ["日常", "温馨", "释然"] },
  { id: 6, label: "害羞", moods: ["暧昧", "撒娇", "幸福"] },
  { id: 20, label: "偷笑", moods: ["搞笑", "调皮", "撒娇"] },
  { id: 21, label: "可爱", moods: ["温馨", "撒娇", "开心"] },
  { id: 106, label: "委屈", moods: ["撒娇", "吐槽", "不安"] },
  { id: 175, label: "卖萌", moods: ["撒娇", "开心"] },
  { id: 176, label: "小纠结", moods: ["不安", "紧张", "吐槽"] },
  { id: 182, label: "笑哭", moods: ["搞笑", "吐槽"] },
  { id: 212, label: "托腮", moods: ["日常", "温馨"] },
  { id: 319, label: "比心", moods: ["幸福", "暧昧", "温馨"] },
  { id: 49, label: "拥抱", moods: ["温馨", "幸福", "安慰"] },
  { id: 66, label: "爱心", moods: ["幸福", "暧昧"] },
  { id: 53, label: "蛋糕", moods: ["开心", "温馨"] },
  { id: 75, label: "月亮", moods: ["晚安", "日常", "温馨"] },
  { id: 74, label: "太阳", moods: ["日常", "开心"] },
  { id: 104, label: "哈欠", moods: ["晚安", "日常"] },
  { id: 178, label: "斜眼笑", moods: ["吐槽", "搞笑"] },
  { id: 285, label: "摸鱼", moods: ["日常", "搞笑"] },
  { id: 324, label: "吃糖", moods: ["幸福", "温馨"] },
  { id: 12, label: "调皮", moods: ["调皮", "撒娇", "搞笑"] },
];

const SUPPORTED_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);
const HEAVY_CONTEXT_RE = /(沉重|噩梦|严肃|安慰|悲伤|隐忍|哭|难过|崩溃)/;

export interface StickerCandidate {
  filePath: string;
  fileName: string;
  tags: string[];
}

export interface StickerPickResult {
  filePath: string;
  fileName: string;
  matchedTags: string[];
  mockDisplayText: string;
}

export interface StickerEngineOptions {
  stickersDir: string;
  enabled?: boolean;
  triggerProb?: number; // 0 - 1，默认 0.20
  rng?: () => number;
}

/**
 * 从文件名直接分词解析情绪/场景标签（文件名即标签，免手写 YAML）。
 * 例：`setsuna_害羞_脸红.png` -> ["setsuna", "害羞", "脸红"]
 */
export function parseStickerTagsFromFilename(fileName: string): string[] {
  const base = path.basename(fileName, path.extname(fileName));
  return base
    .split(/[\s_\-.,，。、+]+/)
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length > 0);
}

/**
 * RP 专属表情包引擎：
 * - 严禁在 /wa2 考据、定时提醒、系统告警等非 RP 消息中触发（isRp=false 强制返回 null）；
 * - 沉重/噩梦/严肃安慰语境强制禁用；
 * - 热扫描 data/stickers/（支持 .png/.jpg/.gif/.webp），文件名即标签；
 * - 单轮最多补发 1 张独立气泡、契合时 15%-25% 概率、连续两轮不重复同图；
 * - LocalMockTransport 回显 `[发送表情包: 文件名]`。
 */
export class StickerEngine {
  private readonly stickersDir: string;
  private enabled: boolean;
  private triggerProb: number;
  private readonly rng: () => number;
  private lastSentFileName: string | null = null;

  constructor(options: StickerEngineOptions) {
    this.stickersDir = options.stickersDir;
    this.enabled = options.enabled ?? true;
    this.triggerProb = Math.min(1, Math.max(0, options.triggerProb ?? 0.2));
    this.rng = options.rng ?? (() => Math.random());
  }

  public updateConfig(cfg: { enabled?: boolean; triggerProb?: number }): void {
    if (cfg.enabled !== undefined) this.enabled = cfg.enabled;
    if (cfg.triggerProb !== undefined && Number.isFinite(cfg.triggerProb)) {
      this.triggerProb = Math.min(1, Math.max(0, cfg.triggerProb));
    }
  }

  public scanStickers(): StickerCandidate[] {
    if (!fs.existsSync(this.stickersDir)) return [];
    const entries = fs.readdirSync(this.stickersDir, { withFileTypes: true });
    const out: StickerCandidate[] = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!SUPPORTED_EXTS.has(ext)) continue;
      out.push({
        filePath: path.join(this.stickersDir, entry.name),
        fileName: entry.name,
        tags: parseStickerTagsFromFilename(entry.name),
      });
    }
    return out;
  }

  public pickSticker(params: {
    isRp: boolean;
    targetEmotion: string;
    replyText: string;
    isNightmare?: boolean;
  }): StickerPickResult | null {
    // 非 RP、总开关关闭或沉重/噩梦/严肃安慰语境强制禁用
    if (!this.enabled || !params.isRp || params.isNightmare) {
      this.lastSentFileName = null;
      return null;
    }
    if (HEAVY_CONTEXT_RE.test(params.targetEmotion) || HEAVY_CONTEXT_RE.test(params.replyText)) {
      this.lastSentFileName = null;
      return null;
    }

    const candidates = this.scanStickers();
    if (candidates.length === 0) {
      this.lastSentFileName = null;
      return null;
    }

    const queryLower = `${params.targetEmotion} ${params.replyText}`.toLowerCase();
    const matched = candidates
      .filter((c) => c.fileName !== this.lastSentFileName) // 连续两轮不重复同图
      .map((c) => {
        const hits = c.tags.filter((tag) => tag.length >= 2 && queryLower.includes(tag));
        return { candidate: c, matchedTags: hits };
      })
      .filter((x) => x.matchedTags.length > 0);

    if (matched.length === 0) {
      this.lastSentFileName = null;
      return null;
    }

    // 契合时 15%-25% 概率触发
    if (this.rng() >= this.triggerProb) {
      this.lastSentFileName = null;
      return null;
    }

    matched.sort((a, b) => b.matchedTags.length - a.matchedTags.length);
    const chosen = matched[0];
    this.lastSentFileName = chosen.candidate.fileName;

    return {
      filePath: chosen.candidate.filePath,
      fileName: chosen.candidate.fileName,
      matchedTags: chosen.matchedTags,
      mockDisplayText: `[发送表情包: ${chosen.candidate.fileName}]`,
    };
  }
}
