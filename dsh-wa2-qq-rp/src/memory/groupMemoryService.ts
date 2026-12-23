import type { StateDb } from "../db/stateDb.js";
import type { FallbackLlmClient } from "../llm/agyClient.js";

export interface GroupMemoryServiceOptions {
  stateDb: StateDb;
  llmClient?: FallbackLlmClient;
  distillEveryN?: number; // 默认每 15 次有效群 RP 互动提炼一次 group_memory
}

export interface GroupInteractionInput {
  groupId: string;
  userId: string;
  nickname?: string;
  userText: string;
  assistantText: string;
  recentLines?: string[];
  nowMs?: number;
}

/**
 * Phase 4 双层群记忆异步提炼服务：
 * - 层 1：`group_member_memory[(group_id, user_id)]`（<= 120 字，严格按群+成员联合主键防跨群串台）
 * - 层 2：`group_memory[group_id]`（<= 300 字，每累计 15 次有效群 RP 互动由 DeepSeek 提炼更新）
 */
export class GroupMemoryService {
  private readonly stateDb: StateDb;
  private readonly llmClient?: FallbackLlmClient;
  private readonly distillEveryN: number;

  constructor(options: GroupMemoryServiceOptions) {
    this.stateDb = options.stateDb;
    this.llmClient = options.llmClient;
    this.distillEveryN = options.distillEveryN ?? 15;
  }

  public async recordGroupInteraction(input: GroupInteractionInput): Promise<{
    interactionCount: number;
    distilledGroupSummary: boolean;
  }> {
    const nowIso = new Date(input.nowMs ?? Date.now()).toISOString();
    const displayName = input.nickname?.trim() || `群友${input.userId.slice(-4)}`;

    // 1. 更新当前群内该成员的轻量印象（<= 120 字，绝不跨群复用）
    const existingMember = this.stateDb.getGroupMemberMemory(input.groupId, input.userId);
    const snippet = input.userText.replace(/\s+/g, " ").trim().slice(0, 40);
    let nextProfile = existingMember?.profile_text ?? "";
    if (!nextProfile) {
      nextProfile = `${displayName}：最近聊过「${snippet}」。`;
    } else if (snippet && !nextProfile.includes(snippet.slice(0, 12))) {
      nextProfile = `${nextProfile} 也聊过「${snippet}」。`;
    }
    if (nextProfile.length > 120) {
      nextProfile = nextProfile.slice(nextProfile.length - 120);
    }

    this.stateDb.upsertGroupMemberMemory({
      group_id: input.groupId,
      user_id: input.userId,
      nickname: displayName,
      profile_text: nextProfile,
      updated_at: nowIso,
    });

    // 2. 递增群有效 RP 互动计数，每累计 15 次提炼更新 group_memory（<= 300 字）
    const existingGroup = this.stateDb.getGroupMemory(input.groupId);
    const nextCount = (existingGroup?.interaction_count ?? 0) + 1;
    let summary = existingGroup?.summary ?? "";
    let distilledGroupSummary = false;

    if (nextCount % this.distillEveryN === 0) {
      distilledGroupSummary = true;
      const contextLines = (input.recentLines ?? []).slice(-20).join("\n");
      if (this.llmClient) {
        try {
          const prompt =
            `请将下面这个 QQ 群里雪菜与群友的近期互动提炼为不超过 260 字的简洁群氛围与话题记忆（纯文本，禁 Markdown）：\n` +
            (summary ? `【旧群记忆】\n${summary}\n\n` : "") +
            `【近期群聊】\n${contextLines || `${displayName}：${input.userText}\n雪菜：${input.assistantText}`}`;
          const res = await this.llmClient.completeText(prompt, {
            taskType: "group_memory",
            scope: `group:${input.groupId}`,
          });
          if (res.trim()) {
            summary = res.replace(/\s+/g, " ").trim().slice(0, 300);
          }
        } catch {
          summary = this.fallbackGroupSummary(summary, displayName, snippet);
        }
      } else {
        summary = this.fallbackGroupSummary(summary, displayName, snippet);
      }
    }

    this.stateDb.upsertGroupMemory({
      group_id: input.groupId,
      summary: summary.slice(0, 300),
      interaction_count: nextCount,
      updated_at: nowIso,
    });

    return { interactionCount: nextCount, distilledGroupSummary };
  }

  private fallbackGroupSummary(prev: string, displayName: string, snippet: string): string {
    const piece = `${displayName}聊过「${snippet}」`;
    const merged = prev ? `${prev}；${piece}` : `本群近期常聊：${piece}`;
    return merged.slice(0, 300);
  }
}
