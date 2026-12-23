export type PacingTier = "excited_fast" | "calm_daily" | "serious_slow";

export interface PlannedBubble {
  text: string;
  delayMs: number;
}

export interface DeliveryPlan {
  tier: PacingTier;
  bubbles: PlannedBubble[];
}

const EXCITED_RE = /(激动|撒娇|吐槽|慌张|搞笑|紧张|暧昧|开心|调皮)/;
const SERIOUS_RE = /(认真|安慰|深度回忆|悲伤|隐忍|不安|决意|沉重|噩梦|倾诉)/;

export function classifyPacingTier(
  targetEmotion: string,
  isNightmare = false,
): PacingTier {
  if (isNightmare || SERIOUS_RE.test(targetEmotion)) {
    return "serious_slow";
  }
  if (EXCITED_RE.test(targetEmotion)) {
    return "excited_fast";
  }
  return "calm_daily";
}

const OPEN_TO_CLOSE: Record<string, string> = {
  "《": "》",
  "「": "」",
  "『": "』",
  "（": "）",
  "(": ")",
  "【": "】",
  "“": "”",
  "‘": "’",
};

const CLOSING_CHARS = new Set(Object.values(OPEN_TO_CLOSE));
const SENTENCE_END_RE = /[。！？!?；;…~～]/;

export function splitIntoSentences(text: string): string[] {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const chunks: string[] = [];
  for (const para of normalized.split(/\n+/)) {
    const p = para.trim();
    if (!p) continue;

    const stack: string[] = [];
    let inDoubleQuote = false;
    let buf = "";

    for (let i = 0; i < p.length; i += 1) {
      const ch = p[i];

      if (ch === '"') {
        inDoubleQuote = !inDoubleQuote;
        buf += ch;
        continue;
      }

      if (OPEN_TO_CLOSE[ch]) {
        stack.push(OPEN_TO_CLOSE[ch]);
        buf += ch;
        continue;
      }

      if (CLOSING_CHARS.has(ch)) {
        const idx = stack.lastIndexOf(ch);
        if (idx !== -1) {
          stack.splice(idx);
        }
        buf += ch;
        continue;
      }

      buf += ch;

      // 只要仍在任意成对符号或直引号内部，遇到终止标点一律不切分
      if (stack.length === 0 && !inDoubleQuote && SENTENCE_END_RE.test(ch)) {
        while (i + 1 < p.length && SENTENCE_END_RE.test(p[i + 1])) {
          i += 1;
          buf += p[i];
        }
        while (i + 1 < p.length && CLOSING_CHARS.has(p[i + 1])) {
          i += 1;
          buf += p[i];
        }
        const s = buf.trim();
        if (s) chunks.push(s);
        buf = "";
      }
    }

    // 兜底：保留末尾残余文本或未闭合左括号后的整段内容，绝不崩溃、不吞字
    const tail = buf.trim();
    if (tail) chunks.push(tail);
  }
  return chunks;
}

function groupBubbles(sentences: string[], maxBubbles: number, targetMaxChars: number): string[] {
  if (sentences.length <= 1 || maxBubbles <= 1) {
    return [sentences.join("")];
  }

  const out: string[] = [];
  let buf = "";
  for (const s of sentences) {
    if (!buf) {
      buf = s;
    } else if (buf.length + s.length <= targetMaxChars && out.length < maxBubbles - 1) {
      buf += s;
    } else if (out.length < maxBubbles - 1) {
      out.push(buf);
      buf = s;
    } else {
      buf += s;
    }
  }
  if (buf) out.push(buf);
  return out;
}

/**
 * 情绪与语境自适应拟真拆句：
 * - excited_fast：2-5 条短气泡（10-35 字），间隔 400-1000ms
 * - calm_daily：1-2 条中短气泡（30-80 字），间隔 1000-2200ms
 * - serious_slow：1-2 条较完整长句（不硬切碎），间隔 2000-4000ms
 */
export function planDeliveryBubbles(params: {
  text: string;
  targetEmotion: string;
  isNightmare?: boolean;
  splitEnabled?: boolean;
  rng?: () => number;
}): DeliveryPlan {
  const rng = params.rng ?? (() => Math.random());
  const tier = classifyPacingTier(params.targetEmotion, Boolean(params.isNightmare));
  if (params.splitEnabled === false) {
    const t = params.text.trim();
    return { tier, bubbles: t ? [{ text: t, delayMs: 0 }] : [] };
  }
  const sentences = splitIntoSentences(params.text);

  if (sentences.length === 0) {
    return { tier, bubbles: [] };
  }

  let texts: string[];
  let minDelay: number;
  let maxDelay: number;

  if (tier === "excited_fast") {
    texts = groupBubbles(sentences, 5, 12);
    minDelay = 400;
    maxDelay = 1000;
  } else if (tier === "calm_daily") {
    texts = groupBubbles(sentences, 2, 65);
    minDelay = 1000;
    maxDelay = 2200;
  } else {
    // serious_slow：尽量保持完整，最多 2 条长气泡
    texts = sentences.length >= 4 && params.text.length > 90
      ? groupBubbles(sentences, 2, Math.ceil(params.text.length / 2))
      : [sentences.join("")];
    minDelay = 2000;
    maxDelay = 4000;
  }

  const bubbles: PlannedBubble[] = texts.map((t, idx) => ({
    text: t,
    delayMs:
      idx === 0
        ? 0
        : Math.round(minDelay + rng() * (maxDelay - minDelay)),
  }));

  return { tier, bubbles };
}
