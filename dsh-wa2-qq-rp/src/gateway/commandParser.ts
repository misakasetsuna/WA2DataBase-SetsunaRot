import type { ParsedCommand } from "../types.js";

/**
 * 解析指令（全部跳过防抖，即时分流）：
 * - /wa2 <问题>（支持 --agy 标记）
 * - /qa on | /qa off
 * - /diary now
 * - /status
 * - /reset_sticky
 */
export function parseCommand(rawText: string): ParsedCommand | null {
  const trimmed = rawText.trim();
  if (!trimmed.startsWith("/")) return null;

  // /wa2 [--agy] <问题> [--agy]
  if (/^\/wa2(?:\s|$)/i.test(trimmed)) {
    const rest = trimmed.slice(4).trim();
    const useAgy = /(?:^|\s)--agy(?:\s|$)/i.test(rest);
    const query = rest.replace(/(?:^|\s)--agy(?=\s|$)/gi, " ").replace(/\s+/g, " ").trim();
    return { kind: "wa2", query, useAgy };
  }

  // /qa on | /qa off
  const qaMatch = trimmed.match(/^\/qa\s+(on|off)\s*$/i);
  if (qaMatch) {
    return { kind: "qa", action: qaMatch[1].toLowerCase() as "on" | "off" };
  }

  // /diary now
  if (/^\/diary\s+now\s*$/i.test(trimmed)) {
    return { kind: "diary_now" };
  }

  // /status
  if (/^\/status\s*$/i.test(trimmed)) {
    return { kind: "status" };
  }

  // /reset_sticky
  if (/^\/reset_sticky\s*$/i.test(trimmed)) {
    return { kind: "reset_sticky" };
  }

  return null;
}
