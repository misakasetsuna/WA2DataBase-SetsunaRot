import type { MessageScope } from "../types.js";

export const HARUKI_FORBIDDEN_RE = /春希くん|春希君|春希|北原/;
export const HARUKI_FORBIDDEN_GLOBAL_RE = /春希くん|春希君|春希|北原/g;

export interface NameRewriteClient {
  rewriteWithoutHaruki(text: string): Promise<string>;
}

export interface PostCheckResult {
  text: string;
  triggeredHarukiRewrite: boolean;
  usedDeterministicFallback: boolean;
}

/**
 * 去机味清洗：剥离残留的 [噩梦碎片...]、[Author's Note]、雪菜：前缀与 Markdown 粗体符号。
 */
export function sanitizeRoboticArtifacts(raw: string): string {
  let text = raw.trim();
  text = text.replace(/\[噩梦碎片[^\]]*\]\s*/g, "");
  text = text.replace(/\[Author's Note\][^\n]*\n?/gi, "");
  text = text.replace(/^(?:小木曾雪菜|雪菜)\s*[:：]\s*/g, "");
  text = text.replace(/\*\*([^*]+)\*\*/g, "$1");
  text = text.replace(/^\s*[-*•]\s+/gm, "");
  text = text.replace(/\n{3,}/g, "\n\n");
  return text.trim();
}

/**
 * 分作用域禁称“春希”硬拦网 + 去机味清洗：
 * - 仅 scope === 'owner_private' 启用 /春希|春希君|春希くん|北原/ 硬拦网；
 * - 命中时不重跑 agy，调用 DeepSeek 做 <1s 无痕去名改写并复检正则；
 * - 复检仍命中则执行确定性正则兜底替换，保证私聊 0 漏嘴；
 * - group_rp 等其他作用域不启用去名拦网。
 */
export async function runPostCheck(params: {
  text: string;
  scope: MessageScope;
  forbidHarukiInPrivate?: boolean;
  rewriteClient?: NameRewriteClient;
}): Promise<PostCheckResult> {
  let cleaned = sanitizeRoboticArtifacts(params.text);

  if (params.scope !== "owner_private" || params.forbidHarukiInPrivate === false) {
    return {
      text: cleaned,
      triggeredHarukiRewrite: false,
      usedDeterministicFallback: false,
    };
  }

  if (!HARUKI_FORBIDDEN_RE.test(cleaned)) {
    return {
      text: cleaned,
      triggeredHarukiRewrite: false,
      usedDeterministicFallback: false,
    };
  }

  // 命中禁词 -> 调 DeepSeek 做快速无痕去名改写
  let rewritten = cleaned;
  if (params.rewriteClient) {
    try {
      const candidate = await params.rewriteClient.rewriteWithoutHaruki(cleaned);
      if (candidate.trim()) {
        rewritten = sanitizeRoboticArtifacts(candidate);
      }
    } catch {
      // 转入确定性兜底
    }
  }

  // 复检正则：若仍存在禁词，执行确定性替换兜底，保证 0 漏嘴
  let usedDeterministicFallback = false;
  if (HARUKI_FORBIDDEN_RE.test(rewritten)) {
    usedDeterministicFallback = true;
    rewritten = rewritten
      .replace(/春希くん|春希君|春希|北原/g, "你")
      .replace(/你{2,}/g, "你");
  }

  return {
    text: rewritten,
    triggeredHarukiRewrite: true,
    usedDeterministicFallback,
  };
}
