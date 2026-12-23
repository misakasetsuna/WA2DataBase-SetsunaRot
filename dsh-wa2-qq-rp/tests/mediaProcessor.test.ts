import { describe, expect, it, vi } from "vitest";
import { StateDb } from "../src/db/stateDb.js";
import {
  MediaProcessor,
  OpenAiCompatVisionClient,
  type VisionClient,
} from "../src/gateway/mediaProcessor.js";
import type { IncomingMessage } from "../src/types.js";

function makeMsg(segments: IncomingMessage["segments"]): IncomingMessage {
  return {
    messageId: "m1",
    chatType: "private",
    userId: "100000001",
    segments,
    timestampMs: Date.now(),
  };
}

describe("MediaProcessor (QQ faces, image MD5 cache, timeout fallback, voice flag)", () => {
  it("maps QQ system faces locally and flags voice messages without ASR", async () => {
    const stateDb = new StateDb(":memory:");
    const processor = new MediaProcessor({ stateDb });
    try {
      const res = await processor.process(
        makeMsg([
          { type: "text", text: "早安" },
          { type: "face", id: 14 },
          { type: "face", id: 99999 },
          { type: "record", file: "voice.amr" },
        ]),
      );
      expect(res.text).toContain("早安[表情:微笑][表情:#99999]");
      expect(res.isVoice).toBe(true);
      expect(res.hasMedia).toBe(true);
    } finally {
      stateDb.close();
    }
  });

  it("hits image_caption_cache on second image with same MD5 without calling VisionClient again", async () => {
    const stateDb = new StateDb(":memory:");
    const describeImage = vi.fn<VisionClient["describeImage"]>().mockResolvedValue(
      "一张冬日傍晚的车站站台照片，路灯微黄，飘着细小的雪花。",
    );
    const processor = new MediaProcessor({
      stateDb,
      visionClient: { describeImage },
      timeoutMs: 500,
    });

    try {
      const imgBytes = Buffer.from("fake-png-binary-content");
      const first = await processor.process(makeMsg([{ type: "image", data: imgBytes }]));
      expect(describeImage).toHaveBeenCalledTimes(1);
      expect(first.imageCaptions[0].fromCache).toBe(false);
      expect(first.text).toContain("冬日傍晚的车站站台照片");

      // 二次发送同内容图片 -> 命中 MD5 缓存，不重复调用 VisionClient
      const second = await processor.process(makeMsg([{ type: "image", data: imgBytes }]));
      expect(describeImage).toHaveBeenCalledTimes(1);
      expect(second.imageCaptions[0].fromCache).toBe(true);
      expect(second.text).toBe(first.text);
    } finally {
      stateDb.close();
    }
  });

  it("degrades to fallback caption on VisionClient timeout without polluting cache", async () => {
    const stateDb = new StateDb(":memory:");
    const describeImage = vi.fn<VisionClient["describeImage"]>().mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve("太慢了"), 300)),
    );
    const processor = new MediaProcessor({
      stateDb,
      visionClient: { describeImage },
      timeoutMs: 30,
      fallbackCaption: "[发了一张图片，暂未加载出来]",
    });

    try {
      const res = await processor.process(
        makeMsg([{ type: "image", md5: "deadbeef01", url: "https://example.com/a.png" }]),
      );
      expect(res.text).toBe("[发了一张图片，暂未加载出来]");
      expect(stateDb.getImageCaption("deadbeef01")).toBeUndefined();
    } finally {
      stateDb.close();
    }
  });

  it("OpenAiCompatVisionClient downloads URL image locally and sends data URL to OpenAI-compatible vision API", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "https://qq.example/pic.png") {
        const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        return new Response(pngHeader, {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "一只可爱的橘猫趴在窗台晒太阳，画面温馨。" } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    try {
      const client = new OpenAiCompatVisionClient({
        baseUrl: "https://api.siliconflow.cn/v1",
        apiKey: "test-key",
        model: "Qwen/Qwen3-VL-8B-Instruct",
      });
      const caption = await client.describeImage({
        md5: "abc",
        url: "https://qq.example/pic.png",
      });
      expect(caption).toBe("一只可爱的橘猫趴在窗台晒太阳，画面温馨。");
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const apiCallBody = String(fetchMock.mock.calls[1][1]?.body ?? "");
      expect(apiCallBody).toContain("data:image/png;base64,");
      expect(apiCallBody).toContain("Qwen/Qwen3-VL-8B-Instruct");
    } finally {
      fetchMock.mockRestore();
    }
  });
});
