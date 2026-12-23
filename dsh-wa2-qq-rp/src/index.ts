import { Wa2BotRuntime, type RuntimeOverrides } from "./runtime.js";

/**
 * 极薄 DSH Host 插件壳（<= 40 行）：
 * - 严禁 `export const Config`（规避 @deepseek-ai/schemastery 解析坑）
 * - 严禁依赖或使用 `ctx.fs.writeText`（inject = []）
 * - 全部生命周期句柄注册在 `ctx.effect(...)` 内，热重载/卸载零残留
 */
export interface CordisContextLike {
  effect: (callback: () => void | (() => void | Promise<void>)) => unknown;
  logger?: (name: string) => { info: (...args: unknown[]) => void };
}

export const name = "wa2-qq-rp";
export const inject: string[] = [];

export function apply(
  ctx: CordisContextLike,
  rawConfig?: Record<string, unknown>,
  overrides?: RuntimeOverrides,
): Wa2BotRuntime {
  const runtime = new Wa2BotRuntime(rawConfig, overrides);
  const log = ctx.logger?.("wa2-qq-rp");

  ctx.effect(() => {
    void runtime.start().then(() => {
      log?.info(`dsh-wa2-qq-rp started (mode=${runtime.config.transport.mode})`);
    });
    return () => {
      void runtime.stop();
    };
  });

  return runtime;
}

export { Wa2BotRuntime } from "./runtime.js";
