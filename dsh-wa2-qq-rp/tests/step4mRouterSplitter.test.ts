import { describe, expect, it } from "vitest";
import { planDeliveryBubbles, splitIntoSentences } from "../src/output/deliveryPacer.js";
import { ROUTER_SYSTEM_PROMPT } from "../src/pipeline/router.js";

describe("Step 4M: DeepSeek 路由器隐式意图规则 + 书名号/引号/括号内防误拆句", () => {
  it("1. 书名号内含感叹号/问号时绝不被拦腰截断（《学生会也有洞！》完整保留）", () => {
    const text =
      "《学生会也有洞！》昨天更了第11话，《药屋少女的呢喃》第三季前天更了第60话。今天先看哪部？";
    const sentences = splitIntoSentences(text);
    expect(sentences).toEqual([
      "《学生会也有洞！》昨天更了第11话，《药屋少女的呢喃》第三季前天更了第60话。",
      "今天先看哪部？",
    ]);

    // 即使在 excited_fast 激进拆句档位下，也绝不能把《学生会也有洞！》劈成两半
    const plan = planDeliveryBubbles({
      text,
      targetEmotion: "开心",
      rng: () => 0.5,
    });
    expect(plan.bubbles.some((b) => b.text.includes("《学生会也有洞！》"))).toBe(true);
    expect(plan.bubbles.some((b) => b.text.endsWith("《学生会也有洞！"))).toBe(false);
    expect(plan.bubbles.some((b) => b.text.startsWith("》"))).toBe(false);
  });

  it("2. 引号与括号内带问号/感叹号均不被劈断", () => {
    const s1 = splitIntoSentences("她笑着说「真的吗？太好了！」然后就跑开了。");
    expect(s1).toEqual(["她笑着说「真的吗？太好了！」然后就跑开了。"]);

    const s2 = splitIntoSentences("今晚别熬太晚（顺便问一句，吃饭了吗？）。早点睡吧！");
    expect(s2).toEqual(["今晚别熬太晚（顺便问一句，吃饭了吗？）。", "早点睡吧！"]);

    const s3 = splitIntoSentences('他说"Why not? Let us go!"于是大家出发了。');
    expect(s3).toEqual(['他说"Why not? Let us go!"于是大家出发了。']);
  });

  it("3. 未闭合的孤立左书名号/左括号不崩溃、不丢字", () => {
    const text = "刚才看到一部叫《没闭合的书名号！后面还有好多字。真的不会丢！";
    const sentences = splitIntoSentences(text);
    expect(sentences).toHaveLength(1);
    expect(sentences[0]).toBe(text);
  });

  it("4. ROUTER_SYSTEM_PROMPT 包含选番/下饭隐式触发 list_watching 与安排查询隐式触发 reminder_action.list", () => {
    expect(ROUTER_SYSTEM_PROMPT).toContain("下饭");
    expect(ROUTER_SYSTEM_PROMPT).toContain('type="list_watching"');
    expect(ROUTER_SYSTEM_PROMPT).toContain("隐式查询安排");
    expect(ROUTER_SYSTEM_PROMPT).toContain('type="list"');
  });
});
