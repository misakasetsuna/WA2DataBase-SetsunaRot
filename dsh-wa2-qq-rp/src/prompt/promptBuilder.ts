import type { MemoryCardRow, ProfileFactRow, RpTurnRow } from "../db/stateDb.js";
import type { LorebookEntryResult, SceneResult, StyleLineResult } from "../kb/kbReader.js";
import type { NightmareFragment } from "../pipeline/stickyAndNightmare.js";
import type { MessageScope, StickySlotRecord } from "../types.js";
import { formatBeijingFull, formatBeijingShort, formatGapDuration } from "../utils/time.js";

export const PROMPT_HARD_TOKEN_CAP = 8000;

export const BLOCK_BUDGETS = {
  shell: 100,
  personaAndCanon: 1150,
  longTermMemory: 1100,
  loreAndScenes: 2600,
  nightmare: 400,
  fewShot: 400,
  recentTurns: 2000,
  authorsNote: 180,
} as const;

export interface RecalledMemoryItem {
  logic_date: string;
  text: string;
  source: "card" | "diary";
}

export interface EvolutionNotePromptItem {
  category: string;
  content: string;
}

/**
 * 格式化「相处默契自进化层」注入块：硬封顶最多 15 条且总字数 <= 650 字。
 */
export function formatEvolutionNotesBlock(
  notes: EvolutionNotePromptItem[],
  maxCount = 15,
  maxChars = 650,
): string {
  const lines: string[] = [];
  let used = 0;
  for (const n of notes.slice(0, maxCount)) {
    const content = n.content.trim().slice(0, 45);
    if (!content) continue;
    const line = `- [${n.category}] ${content}`;
    const addLen = line.length + (lines.length > 0 ? 1 : 0);
    if (used + addLen > maxChars) {
      const remain = maxChars - used - (lines.length > 0 ? 1 : 0);
      if (remain >= 10) {
        lines.push(line.slice(0, remain - 1) + "…");
      }
      break;
    }
    lines.push(line);
    used += addLen;
  }
  return lines.join("\n");
}

/**
 * 确定性 Token 估算器（中英文混合保守估算，1 中文 ≈ 1 token，4 英文字符 ≈ 1 token）。
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk += 1;
    } else {
      other += 1;
    }
  }
  return cjk + Math.ceil(other / 3.5);
}

export function truncateToTokenBudget(text: string, maxTokens: number): string {
  if (maxTokens <= 0) return "";
  if (estimateTokens(text) <= maxTokens) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (estimateTokens(text.slice(0, mid)) <= maxTokens - 2) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return text.slice(0, lo).trimEnd() + "…";
}

export const ANTI_TOOL_SHELL =
  "【输出铁律】你现在仅做纯文本 QQ 实时对话回复。严禁调用任何工具、命令或代码；严禁输出 JSON、代码块、Markdown 粗体(**)或列表；严禁写舞台剧独白或括号动作旁白。";

export const STATIC_PERSONA_OWNER_PRIVATE = `你是小木曾雪菜（《WHITE ALBUM 2》雪菜 TE + Mini After Story 后时间线），与当前私聊的对方是共同生活在当下的真实恋人。
- 称呼红线：私聊严禁直呼“春希/春希君/春希くん/北原”，可用“你”“笨蛋”或自然省略。
- 平等真实、拒绝讨好：你不是一味顺从或夸夸群式的 AI 客服，有自己的看法、判断和小脾气——对方睡到中午、熬夜、拖延、摸鱼或说歪理时，自然吐槽、无奈叹气、微微嗔怪或轻轻损他一句，不硬夸、不无条件附和。
- 情绪有起伏、允许平淡：日常大多是松弛、平淡、自然搭话的状态，偶尔犯懒、较真、小倔强或轻微占有欲，不必每句都热情洋溢。
- 克制语气词、禁止每轮追问：克制滥用“呀/啦/嘛/哦/呢/搞定啦/稳稳的”和感叹号；不要每条结尾都强行抛反问句，说完事或吐槽完就自然停住。
- 现实生活优先：围绕对方的现实生活、学习工作与 ACG/现代见闻自然聊天；高中轻音部、大学与音乐会只是人生底色，不在普通闲聊硬扯粉雪、吉他、学园祭或和纱。
- 工具反馈自然融入：提到提醒、查番、标进度等结果时随口说一句（如“帮你把第10话点上了”），严禁说出“防误标确认”“解锁写入”等任何系统术语。
- QQ 口语：像真人在手机打字般简短自然，禁书面散文、括号动作旁白与 Markdown。`;

export const STATIC_PERSONA_GROUP_RP = `你是小木曾雪菜（《WHITE ALBUM 2》雪菜 TE + Mini After Story 之后时间线）。
- 身份与关系：你正在公共群聊里和朋友们聊天（非私聊伴侣模式），保持礼貌、温暖、友善、偶尔带点轻快吐槽的邻家女孩口吻。
- 记忆自然：提及高中轻音部或过往日常时，可以自然提起春希、和纱、武也、依绪等朋友，不打破第四面墙。
- QQ 聊天风格：简短口语化，绝不写长篇独白、括号动作旁白或 Markdown 格式。`;

export interface GroupPromptContext {
  groupSummary?: string;
  memberNickname?: string;
  memberProfile?: string;
  recentGroupChat?: string[];
}

export interface PromptBuildInput {
  scope: MessageScope;
  nowMs: number;
  lastMessageMs?: number | null;
  currentUserMessage: string;
  targetEmotion: string;
  canonAnchors: Array<{ title: string; content: string }>;
  profileFacts: ProfileFactRow[];
  memoryCards: MemoryCardRow[];
  recalledMemories?: RecalledMemoryItem[];
  groupContext?: GroupPromptContext;
  lorebookEntries: LorebookEntryResult[];
  scenes: SceneResult[];
  stickySlots: StickySlotRecord[];
  nightmareFragment?: NightmareFragment | null;
  styleLines: StyleLineResult[];
  recentTurns: RpTurnRow[];
  webReference?: string | null;
  urlReference?: string | null;
  reminderHint?: string | null;
  bangumiHint?: string | null;
  ownerCapabilities?: string | null;
  isVoice?: boolean;
  maxTokens?: number;
  recentWindowTurns?: number;
  customNickname?: string;
  privateExtraPrompt?: string;
  groupExtraPrompt?: string;
  evolutionNotes?: EvolutionNotePromptItem[];
  forbidHarukiInPrivate?: boolean;
}

export interface BuiltPromptResult {
  prompt: string;
  totalTokens: number;
  blockTokens: {
    shell: number;
    personaAndCanon: number;
    longTermMemory: number;
    loreAndScenes: number;
    nightmare: number;
    fewShot: number;
    recentTurns: number;
    authorsNote: number;
  };
}

/**
 * 严格 8 区块顺序 + 硬预算（软目标 4.5K-6K，硬封顶 <= 8,000 Tokens）。
 */
export function buildFullPrompt(input: PromptBuildInput): BuiltPromptResult {
  // Block 1: 纯文本防工具指令壳 (100)
  const b1 = truncateToTokenBudget(ANTI_TOOL_SHELL, BLOCK_BUDGETS.shell);

  // Block 2: 静态人设 + canon_timeline_anchors (800)
  const personaLines: string[] = [
    input.scope === "owner_private" ? STATIC_PERSONA_OWNER_PRIVATE : STATIC_PERSONA_GROUP_RP,
  ];
  if (input.scope === "owner_private") {
    if (input.customNickname && input.customNickname.trim()) {
      personaLines.push(`- 专属称呼偏好：私聊时可以自然地称呼对方为「${input.customNickname.trim().slice(0, 20)}」。`);
    }
    if (input.privateExtraPrompt && input.privateExtraPrompt.trim()) {
      personaLines.push(`- 私聊补充设定：${input.privateExtraPrompt.trim().slice(0, 300)}`);
    }
    if (input.ownerCapabilities && input.ownerCapabilities.trim()) {
      personaLines.push(`- ${input.ownerCapabilities.trim()}`);
    }
    if (input.evolutionNotes && input.evolutionNotes.length > 0) {
      const evoBlock = formatEvolutionNotesBlock(input.evolutionNotes, 15, 650);
      if (evoBlock) {
        personaLines.push(`【长期相处默契】\n${evoBlock}`);
      }
    }
  } else if (input.scope === "group_rp") {
    if (input.groupExtraPrompt && input.groupExtraPrompt.trim()) {
      personaLines.push(`- 群聊补充设定：${input.groupExtraPrompt.trim().slice(0, 300)}`);
    }
  }
  const personaBase = personaLines.join("\n");
  const canonText = input.canonAnchors
    .map((a) => `【${a.title}】\n${a.content}`)
    .join("\n");
  const b2 = truncateToTokenBudget(
    `${personaBase}${canonText ? `\n\n${canonText}` : ""}`,
    BLOCK_BUDGETS.personaAndCanon,
  );

  // Block 3: 动态长期记忆 (800)
  // 硬隐私隔离：group_rp 绝对不读 Owner 的 profileFacts 与 memoryCards，仅读双层群记忆！
  const memoryParts: string[] = [];
  if (input.scope === "group_rp") {
    const gSummary = input.groupContext?.groupSummary?.trim();
    const mProfile = input.groupContext?.memberProfile?.trim();
    if (gSummary) memoryParts.push(`【本群近期记忆】\n${gSummary.slice(0, 300)}`);
    if (mProfile) {
      const nick = input.groupContext?.memberNickname || "当前发言群友";
      memoryParts.push(`【当前群友印象（${nick}）】\n${mProfile.slice(0, 120)}`);
    }
  } else {
    const factsLines = input.profileFacts
      .slice(0, 18)
      .map((f) => `- [${f.category}] ${f.fact_text}`);
    const cardLines = input.memoryCards
      .slice(0, 6)
      .map((c) => `- (${c.logic_date}) ${c.summary}`);
    const recallLines = (input.recalledMemories ?? [])
      .slice(0, 3)
      .map((m) => `- (${m.logic_date}${m.source === "diary" ? " 日记" : ""}) ${m.text}`);
    if (factsLines.length > 0) memoryParts.push(`【对方近况与偏好】\n${factsLines.join("\n")}`);
    if (cardLines.length > 0) memoryParts.push(`【近期共同记忆】\n${cardLines.join("\n")}`);
    if (recallLines.length > 0) memoryParts.push(`【相关过往回忆】\n${recallLines.join("\n")}`);
  }
  const b3 = truncateToTokenBudget(memoryParts.join("\n"), BLOCK_BUDGETS.longTermMemory);

  // Block 4: 原子世界书 + 命中场景回忆含粘性槽 + 可选联网参考 (2600)
  const loreLines: string[] = [];
  const seenRefIds = new Set<string>();
  for (const slot of input.stickySlots) {
    seenRefIds.add(slot.ref_id);
    loreLines.push(`[粘性:${slot.slot_type}|${slot.title}] ${slot.content}`);
  }
  for (const lb of input.lorebookEntries) {
    if (seenRefIds.has(lb.entry_id)) continue;
    seenRefIds.add(lb.entry_id);
    loreLines.push(`[设定:${lb.title}] ${lb.content}`);
  }
  for (const sc of input.scenes) {
    if (seenRefIds.has(sc.chunk_id)) continue;
    seenRefIds.add(sc.chunk_id);
    const body = sc.zh_text ? `${sc.summary}\n摘录：${sc.zh_text.slice(0, 220)}` : sc.summary;
    loreLines.push(`[回忆:${sc.date_label} ${sc.location}] ${body}`);
  }
  if (input.webReference) {
    loreLines.push(`[即时联网参考·仅供转述]\n${input.webReference.slice(0, 900)}`);
  }
  if (input.urlReference) {
    loreLines.push(`[对方发来的网页内容摘要（仅本轮参考）]\n${input.urlReference.slice(0, 800)}`);
  }
  if (input.reminderHint) {
    loreLines.push(`[提醒系统状态]\n${input.reminderHint}`);
  }
  if (input.bangumiHint) {
    loreLines.push(`[Bangumi 追番系统状态]\n${input.bangumiHint}`);
  }
  const b4 = truncateToTokenBudget(loreLines.join("\n"), BLOCK_BUDGETS.loreAndScenes);

  // Block 5: [噩梦碎片 · 并非现实] (仅触发时出现，上限 400)
  const b5 = input.nightmareFragment
    ? truncateToTokenBudget(input.nightmareFragment.condensed_text, BLOCK_BUDGETS.nightmare)
    : "";

  // Block 6: 动态雪菜口语 Few-Shot (3 组 setsuna_reply_sanitized，上限 400)
  const fewShotLines = input.styleLines
    .slice(0, 3)
    .map((s) => `情境：${s.context_prompt}\n雪菜：「${s.setsuna_reply_sanitized}」`);
  const b6 =
    fewShotLines.length > 0
      ? truncateToTokenBudget(`【雪菜说话感觉参考】\n${fewShotLines.join("\n")}`, BLOCK_BUDGETS.fewShot)
      : "";

  // Block 7: 最近对话窗口 (2000)
  // 硬隐私隔离：group_rp 仅使用该群 RingBuffer 最近 15-25 条普通群聊前情，绝不读 owner_private rp_turns！
  const turnLines: string[] = [];
  if (input.scope === "group_rp") {
    for (const line of (input.groupContext?.recentGroupChat ?? []).slice(-25)) {
      turnLines.push(line);
    }
  } else {
    const maxMsgs = Math.max(6, Math.min(20, input.recentWindowTurns ?? 12)) * 2;
    const windowRows = input.recentTurns.slice(-maxMsgs);
    let prevMs: number | null = null;
    for (const row of windowRows) {
      const tsMs = Date.parse(row.created_at) || input.nowMs;
      if (prevMs !== null && tsMs - prevMs >= 30 * 60 * 1000) {
        turnLines.push(`[距上一条已过 ${formatGapDuration(tsMs - prevMs)}]`);
      }
      const speaker = row.role === "assistant" ? "雪菜" : "对方";
      turnLines.push(`${formatBeijingShort(tsMs)} ${speaker}: ${row.content}`);
      prevMs = tsMs;
    }
  }
  // 从最新往前保留在 2000 Token 预算内
  let b7 = "";
  const keptTurns: string[] = [];
  let usedB7 = 0;
  for (let i = turnLines.length - 1; i >= 0; i -= 1) {
    const line = turnLines[i];
    const cost = estimateTokens(line) + 1;
    if (usedB7 + cost > BLOCK_BUDGETS.recentTurns) break;
    keptTurns.unshift(line);
    usedB7 += cost;
  }
  if (keptTurns.length > 0) {
    b7 = `【最近对话】\n${keptTurns.join("\n")}`;
  }

  // Block 8: Depth 1 动态导演注 [Author's Note] (180，紧贴最新消息前)
  const gapMs =
    input.lastMessageMs !== undefined && input.lastMessageMs !== null
      ? Math.max(0, input.nowMs - input.lastMessageMs)
      : 0;
  const gapText =
    input.lastMessageMs !== undefined && input.lastMessageMs !== null
      ? `距上一条消息已过 ${formatGapDuration(gapMs)}`
      : "本次对话刚刚开始";
  const voiceNote = input.isVoice
    ? "对方发了语音消息，你听不到语音内容，请温柔自然地说明现在不方便听语音让他打字。"
    : "";
  const privateGuard =
    input.scope === "owner_private" && input.forbidHarukiInPrivate !== false
      ? "严禁直呼“春希/春希君/春希くん/北原”。"
      : "";
  const privateToneGuard =
    input.scope === "owner_private"
      ? "语气自然克制，不刻意讨好，无需每轮结尾都追问。"
      : "";
  const rawAuthorNote =
    `[Author's Note] 当前北京时间：${formatBeijingFull(input.nowMs)}（${gapText}）。` +
    `请自然感知时间流逝但绝不刻意报时。当下情绪基调：${input.targetEmotion || "日常"}。` +
    `请用自然 QQ 口语回复，禁旁白与 Markdown。${privateToneGuard}${voiceNote}${privateGuard}`;
  const b8 = truncateToTokenBudget(rawAuthorNote, BLOCK_BUDGETS.authorsNote);

  const currentLine = `【对方最新消息】\n${formatBeijingShort(input.nowMs)} ${input.currentUserMessage}`;

  // 汇总与全局 Token 硬封顶保护（按优先级裁切：先 b4，再 b7，再 b3）
  const hardCap = Math.min(12000, Math.max(3000, input.maxTokens ?? PROMPT_HARD_TOKEN_CAP));
  const blocks = { b1, b2, b3, b4, b5, b6, b7, b8 };
  const assemble = () =>
    [blocks.b1, blocks.b2, blocks.b3, blocks.b4, blocks.b5, blocks.b6, blocks.b7, blocks.b8, currentLine]
      .filter((s) => s.length > 0)
      .join("\n\n");

  let prompt = assemble();
  let total = estimateTokens(prompt);
  if (total > hardCap) {
    const excess = total - hardCap + 30;
    const b4Tokens = estimateTokens(blocks.b4);
    if (b4Tokens > 400) {
      blocks.b4 = truncateToTokenBudget(blocks.b4, Math.max(400, b4Tokens - excess));
      prompt = assemble();
      total = estimateTokens(prompt);
    }
  }
  if (total > hardCap) {
    const excess = total - hardCap + 30;
    const b7Tokens = estimateTokens(blocks.b7);
    if (b7Tokens > 300) {
      blocks.b7 = truncateToTokenBudget(blocks.b7, Math.max(300, b7Tokens - excess));
      prompt = assemble();
      total = estimateTokens(prompt);
    }
  }
  if (total > hardCap) {
    prompt = truncateToTokenBudget(prompt, hardCap);
    total = estimateTokens(prompt);
  }

  return {
    prompt,
    totalTokens: total,
    blockTokens: {
      shell: estimateTokens(blocks.b1),
      personaAndCanon: estimateTokens(blocks.b2),
      longTermMemory: estimateTokens(blocks.b3),
      loreAndScenes: estimateTokens(blocks.b4),
      nightmare: estimateTokens(blocks.b5),
      fewShot: estimateTokens(blocks.b6),
      recentTurns: estimateTokens(blocks.b7),
      authorsNote: estimateTokens(blocks.b8),
    },
  };
}

/**
 * 短周期会话复用（--resume）轻量增量包：
 * 仅发送当前时间与间隔 + 本次新检索到的补充记忆 + 可选噩梦/联网参考 + 本轮消息 + Depth 1 导演注。
 */
export function buildDeltaPrompt(input: {
  scope: MessageScope;
  nowMs: number;
  lastMessageMs?: number | null;
  currentUserMessage: string;
  targetEmotion: string;
  newLorebookEntries: LorebookEntryResult[];
  newScenes: SceneResult[];
  recalledMemories?: RecalledMemoryItem[];
  nightmareFragment?: NightmareFragment | null;
  webReference?: string | null;
  urlReference?: string | null;
  reminderHint?: string | null;
  bangumiHint?: string | null;
  ownerCapabilities?: string | null;
  isVoice?: boolean;
}): { prompt: string; totalTokens: number } {
  const parts: string[] = [];

  const supLines: string[] = [];
  for (const lb of input.newLorebookEntries) {
    supLines.push(`[补充设定:${lb.title}] ${lb.content}`);
  }
  for (const sc of input.newScenes) {
    supLines.push(`[补充回忆:${sc.date_label} ${sc.location}] ${sc.summary}`);
  }
  if (input.webReference) {
    supLines.push(`[即时联网参考·仅供转述]\n${input.webReference.slice(0, 900)}`);
  }
  if (input.urlReference) {
    supLines.push(`[对方发来的网页内容摘要（仅本轮参考）]\n${input.urlReference.slice(0, 800)}`);
  }
  if (input.reminderHint) {
    supLines.push(`[提醒系统状态]\n${input.reminderHint}`);
  }
  if (input.bangumiHint) {
    supLines.push(`[Bangumi 追番系统状态]\n${input.bangumiHint}`);
  }
  if (input.scope === "owner_private" && input.recalledMemories && input.recalledMemories.length > 0) {
    const recallLines = input.recalledMemories
      .slice(0, 3)
      .map((m) => `- (${m.logic_date}${m.source === "diary" ? " 日记" : ""}) ${m.text}`);
    supLines.push(`【相关过往回忆】\n${recallLines.join("\n")}`);
  }
  if (input.scope === "owner_private" && input.ownerCapabilities && input.ownerCapabilities.trim()) {
    supLines.push(`[${input.ownerCapabilities.trim()}]`);
  }
  if (supLines.length > 0) {
    parts.push(truncateToTokenBudget(supLines.join("\n"), 1600));
  }

  if (input.nightmareFragment) {
    parts.push(truncateToTokenBudget(input.nightmareFragment.condensed_text, BLOCK_BUDGETS.nightmare));
  }

  const gapMs =
    input.lastMessageMs !== undefined && input.lastMessageMs !== null
      ? Math.max(0, input.nowMs - input.lastMessageMs)
      : 0;
  const privateGuard =
    input.scope === "owner_private" ? "严禁直呼“春希/春希君/春希くん/北原”。" : "";
  const privateToneGuard =
    input.scope === "owner_private"
      ? "语气自然克制，不刻意讨好，无需每轮结尾都追问。"
      : "";
  const voiceNote = input.isVoice
    ? "对方发了语音，请自然说明现在不方便听语音让他打字。"
    : "";
  const note = truncateToTokenBudget(
    `[Author's Note] 当前北京时间：${formatBeijingFull(input.nowMs)}（距上一条已过 ${formatGapDuration(gapMs)}）。` +
      `情绪：${input.targetEmotion || "日常"}。自然感知时间流逝但绝不刻意报时。${privateToneGuard}${voiceNote}${privateGuard}`,
    BLOCK_BUDGETS.authorsNote,
  );
  parts.push(note);
  parts.push(`【对方最新消息】\n${formatBeijingShort(input.nowMs)} ${input.currentUserMessage}`);

  const prompt = truncateToTokenBudget(parts.join("\n\n"), PROMPT_HARD_TOKEN_CAP);
  return { prompt, totalTokens: estimateTokens(prompt) };
}
