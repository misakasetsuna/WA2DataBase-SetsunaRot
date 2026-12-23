import { describe, expect, it } from "vitest";
import { JointRouter, type RouterLlmClient } from "../src/pipeline/router.js";

describe("JointRouter (8-item JSON schema, fallback defaults, scope guards)", () => {
  it("parses valid 8-item JSON (including fenced JSON) for owner_private", async () => {
    const mockClient: RouterLlmClient = {
      completeJson: async () =>
        "```json\n" +
        JSON.stringify({
          need_scene_rag: true,
          search_keywords: ["峰城祭", "轻音部", "白色相簿"],
          semantic_query: "高中峰城祭轻音部演出回忆",
          topic_shifted: true,
          is_goodnight_intent: false,
          nightmare_relevance: 1,
          direct_nightmare_inquiry: false,
          target_emotion: "温馨",
          need_web_search: true,
          web_query: "东京今天天气",
          reminder_action: {
            type: "create",
            text: "明天早上八点开会",
            time_expr: "明天 08:00",
            ambiguous: false,
          },
        }) +
        "\n```",
    };

    const router = new JointRouter(mockClient);
    const res = await router.route({
      scope: "owner_private",
      recentTurns: [{ role: "user", content: "还记得峰城祭吗？" }],
      currentMessage: "顺便帮我查下东京天气，提醒我明天八点开会",
      stickySlotTitles: ["成田机场"],
    });

    expect(res.usedFallback).toBe(false);
    expect(res.decision.need_scene_rag).toBe(true);
    expect(res.decision.search_keywords).toEqual(["峰城祭", "轻音部", "白色相簿"]);
    expect(res.decision.topic_shifted).toBe(true);
    expect(res.decision.nightmare_relevance).toBe(1);
    expect(res.decision.need_web_search).toBe(true);
    expect(res.decision.web_query).toBe("东京今天天气");
    expect(res.decision.reminder_action.type).toBe("create");
  });

  it("forcibly disables need_web_search and reminder_action outside owner_private scope", async () => {
    const mockClient: RouterLlmClient = {
      completeJson: async () =>
        JSON.stringify({
          need_scene_rag: true,
          search_keywords: ["音乐室"],
          semantic_query: "音乐室",
          topic_shifted: false,
          is_goodnight_intent: false,
          nightmare_relevance: 0,
          target_emotion: "日常",
          need_web_search: true,
          web_query: "今天热搜",
          reminder_action: { type: "create", text: "群友提醒", time_expr: "明天" },
        }),
    };

    const router = new JointRouter(mockClient);
    const res = await router.route({
      scope: "group_rp",
      recentTurns: [],
      currentMessage: "帮我查热搜并设个提醒",
      stickySlotTitles: [],
    });

    expect(res.usedFallback).toBe(false);
    expect(res.decision.need_web_search).toBe(false);
    expect(res.decision.web_query).toBe("");
    expect(res.decision.reminder_action).toEqual({ type: "none" });
  });

  it("falls back safely to defaults on invalid JSON or LLM error", async () => {
    const failingClient: RouterLlmClient = {
      completeJson: async () => {
        throw new Error("Network timeout");
      },
    };
    const router = new JointRouter(failingClient);
    const res = await router.route({
      scope: "owner_private",
      recentTurns: [],
      currentMessage: "晚安雪菜",
      stickySlotTitles: [],
    });
    expect(res.usedFallback).toBe(true);
    expect(res.decision.need_scene_rag).toBe(false);
    expect(res.decision.nightmare_relevance).toBe(0);
    expect(res.decision.reminder_action.type).toBe("none");
  });
});
