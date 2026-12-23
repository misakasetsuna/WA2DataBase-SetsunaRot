import { Wa2BotRuntime } from "./runtime.js";

/**
 * 独立免宿主启动入口（零 DSH / Cordis 依赖）：
 * `npm run start:standalone` 或 `node dist/standalone.js`
 * 即使未来 DSH 升级变更插件接口，也可零停机切独立进程 24h 运行。
 */
export async function startStandalone(
  rawConfig?: Record<string, unknown>,
): Promise<Wa2BotRuntime> {
  const runtime = new Wa2BotRuntime(rawConfig);
  await runtime.start();
  return runtime;
}

const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith("standalone.js") || process.argv[1].endsWith("standalone.ts"));

if (isDirectRun) {
  void startStandalone().then((runtime) => {
    console.log(
      `[dsh-wa2-qq-rp standalone] started | mode=${runtime.config.transport.mode} | owner=${runtime.config.owner_qq} | kb_scenes=${runtime.kbReader.stats.sceneVectorsCount}`,
    );
    const shutdown = async () => {
      await runtime.stop();
      process.exit(0);
    };
    process.once("SIGINT", () => void shutdown());
    process.once("SIGTERM", () => void shutdown());
  });
}
