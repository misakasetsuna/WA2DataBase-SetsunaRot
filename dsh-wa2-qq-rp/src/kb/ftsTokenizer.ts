/**
 * 适配 wa2_kb.sqlite 的 FTS5 (unicode61 + cjk_bigram_fallback) 查询构造器。
 * 清洗特殊符号，避免 FTS5 语法报错，并自动切分 CJK 双字/整词以最大化召回。
 */
const CJK_RUN_RE = /[\u4e00-\u9fff\u3040-\u30ff]+/g;
const LATIN_NUM_RE = /[A-Za-z0-9_]+/g;

function escapeFtsToken(token: string): string {
  const cleaned = token.replace(/["'()*^:+-]/g, "").trim();
  return cleaned ? `"${cleaned}"` : "";
}

export function extractSearchTokens(inputs: string[]): string[] {
  const seen = new Set<string>();
  const tokens: string[] = [];

  const push = (t: string) => {
    const s = t.trim();
    if (!s || seen.has(s)) return;
    seen.add(s);
    tokens.push(s);
  };

  for (const raw of inputs) {
    if (!raw) continue;
    const cjkRuns = raw.match(CJK_RUN_RE) ?? [];
    for (const run of cjkRuns) {
      if (run.length <= 6) {
        push(run);
      }
      if (run.length >= 2) {
        for (let i = 0; i < run.length - 1; i += 1) {
          push(run.slice(i, i + 2));
        }
      } else {
        push(run);
      }
    }
    const latinRuns = raw.match(LATIN_NUM_RE) ?? [];
    for (const run of latinRuns) {
      if (run.length >= 2) {
        push(run.toLowerCase());
      }
    }
  }

  return tokens.slice(0, 24);
}

export function buildFtsOrQuery(inputs: string[]): string | null {
  const tokens = extractSearchTokens(inputs)
    .map(escapeFtsToken)
    .filter((t) => t.length > 0);
  if (tokens.length === 0) return null;
  return tokens.join(" OR ");
}
