import readline from "node:readline";
import { Wa2BotRuntime } from "./runtime.js";
import { LocalMockTransport } from "./transport/localMockTransport.js";

async function main(): Promise<void> {
  const transport = new LocalMockTransport({ httpEnabled: false });
  const runtime = new Wa2BotRuntime(
    {
      gateway: { debounce_ms: 800, max_window_ms: 3000 },
    },
    {
      transport,
      deliveryDelayScale: 0.25,
    },
  );
  await runtime.start();

  console.log(
    `[dsh-wa2-qq-rp 本地试聊 CLI] owner=${runtime.config.owner_qq} | agy_mode=${runtime.config.agy.mode} | kb_scenes=${runtime.kbReader.stats.sceneVectorsCount}`,
  );
  console.log(
    "直接输入消息体验雪菜 RP（支持 /wa2 <问题>、/qa on|off、/diary now、/status、/reset_sticky），输入 exit 退出：",
  );

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: "owner> ",
  });

  let printedCount = 0;
  const flushOutput = () => {
    while (printedCount < transport.sentMessages.length) {
      const out = transport.sentMessages[printedCount];
      printedCount += 1;
      console.log(`\n雪菜> ${out.text}`);
    }
  };

  const pollOut = setInterval(flushOutput, 200);

  rl.prompt();
  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (trimmed === "exit" || trimmed === "quit") {
      rl.close();
      return;
    }
    if (trimmed) {
      await transport.emitText(runtime.config.owner_qq, trimmed);
      flushOutput();
    }
    rl.prompt();
  });

  rl.on("close", async () => {
    clearInterval(pollOut);
    await runtime.stop();
    process.exit(0);
  });
}

void main();
