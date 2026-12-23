import fs from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import type { PluginConfig } from "./types.js";

export const DEFAULT_CONFIG: PluginConfig = {
  owner_qq: "100000001",
  phase4_enabled: false,
  allowed_groups: [],
  group_daily_agy_limit: 50,
  kb_sqlite_path: "../wa2-kb/cache/smoke_pilot.sqlite",
  state_db_path: "./data/wa2_state.sqlite",
  transport: {
    mode: "local_mock",
    local_mock: {
      http_enabled: false,
      http_port: 18790,
    },
    onebot_ws: {
      host: "127.0.0.1",
      port: 33180,
      path: "/onebot/v11/ws",
      bearer_token: "",
      tls_cert_path: "",
      tls_key_path: "",
      heartbeat_interval_ms: 15_000,
      offline_alert_ms: 5 * 60 * 1000,
    },
  },
  web: {
    enabled: false,
    host: "127.0.0.1",
    port: 33181,
    tls_cert_path: "",
    tls_key_path: "",
    auth_token: "",
    login_password: "",
    backup_latest_path: "./data/wa2_memory_latest.tar.gz",
    max_failed_attempts: 5,
    lockout_ms: 15 * 60 * 1000,
  },
  gateway: {
    debounce_ms: 4000,
    max_window_ms: 12000,
    qa_ttl_ms: 15 * 60 * 1000,
    group_ring_buffer_size: 45,
  },
  vision: {
    enabled: true,
    base_url: "",
    api_key: "",
    api_key_env: "VISION_API_KEY",
    model: "Qwen/Qwen3-VL-8B-Instruct",
    timeout_ms: 15000,
    fallback_caption: "[发了一张图片，暂未加载出来]",
  },
  embedding: {
    base_url: "",
    api_key: "",
    api_key_env: "EMBED_API_KEY",
    model: "BAAI/bge-m3",
  },
  alerts: {
    edge_offline_minutes: 5,
  },
  postcheck: {
    forbid_haruki_in_private: true,
  },
  persona: {
    custom_nickname: "",
    private_extra_prompt: "",
    group_extra_prompt: "",
    evolution_enabled: true,
    evolution_mode: "auto",
  },
  owner_tools: {
    web_search_enabled: true,
    reminders_enabled: true,
    url_reader_enabled: true,
    bangumi_enabled: true,
  },
  bangumi: {
    access_token: "",
    access_token_env: "BANGUMI_ACCESS_TOKEN",
    base_url: "https://api.bgm.tv/v0",
    timeout_ms: 10000,
  },
  delivery: {
    split_enabled: true,
    delay_scale: 1.0,
    qq_face_enabled: true,
  },
  prompt: {
    max_tokens: 8000,
    recent_window_turns: 12,
  },
  retrieval: {
    lorebook_budget_tokens: 450,
    scene_top_k: 2,
    vector_enabled: true,
  },
  phase4: {
    wake_prefixes: ["/rp ", "#雪菜 "],
    group_qa_enabled: true,
    group_stickers_enabled: true,
    group_nightmare_enabled: true,
    group_rp_cooldown_sec: 8,
    group_qa_cooldown_sec: 15,
    group_context_messages: 20,
  },
  router: {
    base_url: "https://api.deepseek.com/v1",
    api_key_env: "DEEPSEEK_API_KEY",
    model: "deepseek-chat",
    timeout_ms: 15000,
  },
  sticky: {
    default_turns: 5,
    max_scenes: 3,
    max_lorebooks: 4,
  },
  nightmare: {
    prob_rel0: 0.05,
    prob_rel1: 0.15,
    prob_rel2: 0.6,
  },
  agy: {
    mode: "mock",
    provider: "agy_cli",
    api_base_url: "",
    api_key_env: "PRIMARY_LLM_API_KEY",
    model: "gemini-4-neon-medium",
    group_model: "gemini-4-hydrogen-medium",
    diary_model: "gemini-4-neon-medium",
    empty_cwd: "./data/agy_empty_cwd",
    session_reuse_enabled: true,
    max_reuse_gap_minutes: 360,
    max_reuse_gap_ms: 360 * 60 * 1000,
    max_reuse_turns: 25,
    print_timeout_sec: 60,
    low_quota_alert_percent: 10,
  },
  stickers: {
    enabled: true,
    dir: "./data/stickers",
    trigger_prob: 0.2,
  },
  diary: {
    dir: "./data/diaries",
    auto_goodnight_enabled: true,
    fallback_hour_cst: 4,
    min_turns: 3,
    append_min_turns: 4,
    include_setsuna_note: true,
  },
  memory: {
    window_turns: 12,
    compress_threshold_turns: 12,
  },
  reminders: {
    poll_interval_ms: 30_000,
  },
  audit: {
    retention_days: 30,
  },
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function deepMerge<T extends Record<string, unknown>>(
  base: T,
  override?: Record<string, unknown>,
): T {
  if (!override) return structuredClone(base);
  const out: Record<string, unknown> = structuredClone(base);
  for (const [key, value] of Object.entries(override)) {
    if (value === undefined) continue;
    if (isPlainObject(value) && isPlainObject(out[key])) {
      out[key] = deepMerge(out[key] as Record<string, unknown>, value);
    } else {
      out[key] = value;
    }
  }
  return out as T;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export interface LoadConfigOptions {
  baseDir?: string;
  configPath?: string;
  rawConfig?: Record<string, unknown>;
}

/**
 * 从独立 config.yaml 与 Cordis 传入的 rawConfig 合并加载配置。
 * 严格不导出 schemastery Config，规避 DSH @deepseek-ai/schemastery 解析坑。
 */
export function loadPluginConfig(options: LoadConfigOptions = {}): PluginConfig {
  const baseDir = options.baseDir ?? process.cwd();
  const raw = options.rawConfig ?? {};
  const explicitPath =
    options.configPath ??
    (typeof raw.configPath === "string" && raw.configPath.trim() !== ""
      ? raw.configPath.trim()
      : undefined);

  const resolvedYamlPath = explicitPath
    ? path.isAbsolute(explicitPath)
      ? explicitPath
      : path.resolve(baseDir, explicitPath)
    : path.resolve(baseDir, "config.yaml");

  let yamlData: Record<string, unknown> = {};
  if (fs.existsSync(resolvedYamlPath)) {
    const content = fs.readFileSync(resolvedYamlPath, "utf8");
    const parsed = parseYaml(content);
    if (isPlainObject(parsed)) {
      yamlData = parsed;
    }
  }

  // Merge order: DEFAULT_CONFIG <- config.yaml <- rawConfig (excluding configPath)
  const rawWithoutPath: Record<string, unknown> = { ...raw };
  delete rawWithoutPath.configPath;

  const merged = deepMerge(
    deepMerge(DEFAULT_CONFIG as unknown as Record<string, unknown>, yamlData),
    rawWithoutPath,
  ) as unknown as PluginConfig;

  // Normalize string IDs & clamp safe ranges
  merged.owner_qq = String(merged.owner_qq ?? "").trim();
  merged.allowed_groups = Array.isArray(merged.allowed_groups)
    ? merged.allowed_groups.map((g) => String(g).trim()).filter(Boolean)
    : [];

  merged.gateway.debounce_ms = clamp(Number(merged.gateway.debounce_ms) || 4000, 100, 10000);
  merged.gateway.max_window_ms = Math.max(
    merged.gateway.debounce_ms,
    Number(merged.gateway.max_window_ms) || 12000,
  );
  merged.gateway.qa_ttl_ms = Math.max(1000, Number(merged.gateway.qa_ttl_ms) || 900000);
  merged.gateway.group_ring_buffer_size = clamp(
    Number(merged.gateway.group_ring_buffer_size) || 45,
    40,
    50,
  );

  merged.sticky.default_turns = clamp(Number(merged.sticky.default_turns) || 5, 3, 10);
  merged.sticky.max_scenes = clamp(Number(merged.sticky.max_scenes) || 3, 1, 10);
  merged.sticky.max_lorebooks = clamp(Number(merged.sticky.max_lorebooks) || 4, 1, 10);

  // 同步 agy.max_reuse_gap_minutes 与 max_reuse_gap_ms（优先采用显式配置的 minutes）
  const rawAgy = (isPlainObject(raw.agy) ? raw.agy : {}) as Record<string, unknown>;
  const yamlAgy = (isPlainObject(yamlData.agy) ? yamlData.agy : {}) as Record<string, unknown>;
  const hasExplicitMin =
    rawAgy.max_reuse_gap_minutes !== undefined || yamlAgy.max_reuse_gap_minutes !== undefined;
  const hasExplicitMs =
    rawAgy.max_reuse_gap_ms !== undefined || yamlAgy.max_reuse_gap_ms !== undefined;

  if (hasExplicitMin) {
    merged.agy.max_reuse_gap_minutes = clamp(Number(merged.agy.max_reuse_gap_minutes) || 360, 10, 10080);
    merged.agy.max_reuse_gap_ms = merged.agy.max_reuse_gap_minutes * 60 * 1000;
  } else if (hasExplicitMs) {
    merged.agy.max_reuse_gap_ms = Math.max(60_000, Number(merged.agy.max_reuse_gap_ms) || 360 * 60 * 1000);
    merged.agy.max_reuse_gap_minutes = Math.round(merged.agy.max_reuse_gap_ms / 60_000);
  } else {
    merged.agy.max_reuse_gap_minutes = 360;
    merged.agy.max_reuse_gap_ms = 360 * 60 * 1000;
  }
  merged.agy.max_reuse_turns = clamp(Number(merged.agy.max_reuse_turns) || 25, 5, 200);
  merged.agy.print_timeout_sec = clamp(Number(merged.agy.print_timeout_sec) || 60, 30, 120);
  merged.agy.low_quota_alert_percent = clamp(Number(merged.agy.low_quota_alert_percent) || 10, 1, 50);
  merged.agy.provider = merged.agy.provider === "openai_compat" ? "openai_compat" : "agy_cli";
  merged.agy.api_base_url = String(merged.agy.api_base_url ?? "").trim().replace(/\/+$/, "");
  merged.agy.api_key_env = String(merged.agy.api_key_env ?? "PRIMARY_LLM_API_KEY").trim() || "PRIMARY_LLM_API_KEY";

  merged.nightmare.prob_rel0 = clamp(Number(merged.nightmare.prob_rel0 ?? 0.05), 0, 1);
  merged.nightmare.prob_rel1 = clamp(Number(merged.nightmare.prob_rel1 ?? 0.15), 0, 1);
  merged.nightmare.prob_rel2 = clamp(Number(merged.nightmare.prob_rel2 ?? 0.6), 0, 1);
  merged.group_daily_agy_limit = clamp(Number(merged.group_daily_agy_limit ?? 50), 0, 5000);

  merged.alerts.edge_offline_minutes = clamp(Number(merged.alerts.edge_offline_minutes) || 5, 1, 60);
  merged.delivery.delay_scale = clamp(Number(merged.delivery.delay_scale ?? 1.0), 0, 2.0);
  merged.stickers.trigger_prob = clamp(Number(merged.stickers.trigger_prob ?? 0.2), 0, 1);
  merged.prompt.max_tokens = clamp(Number(merged.prompt.max_tokens) || 8000, 3000, 12000);
  merged.prompt.recent_window_turns = clamp(Number(merged.prompt.recent_window_turns) || 12, 6, 20);
  merged.retrieval.lorebook_budget_tokens = clamp(Number(merged.retrieval.lorebook_budget_tokens) || 450, 200, 800);
  merged.retrieval.scene_top_k = clamp(Number(merged.retrieval.scene_top_k) || 2, 1, 4);
  merged.diary.fallback_hour_cst = clamp(Number(merged.diary.fallback_hour_cst ?? 4), 0, 23);
  merged.diary.min_turns = clamp(Number(merged.diary.min_turns) || 3, 1, 20);
  merged.diary.append_min_turns = clamp(Number(merged.diary.append_min_turns) || 4, 1, 20);
  merged.phase4.group_rp_cooldown_sec = clamp(Number(merged.phase4.group_rp_cooldown_sec ?? 8), 0, 120);
  merged.phase4.group_qa_cooldown_sec = clamp(Number(merged.phase4.group_qa_cooldown_sec ?? 15), 0, 120);
  merged.phase4.group_context_messages = clamp(Number(merged.phase4.group_context_messages) || 20, 5, 40);
  if (!Array.isArray(merged.phase4.wake_prefixes) || merged.phase4.wake_prefixes.length === 0) {
    merged.phase4.wake_prefixes = ["/rp ", "#雪菜 "];
  }
  merged.persona.custom_nickname = String(merged.persona.custom_nickname ?? "").trim().slice(0, 20);
  merged.persona.private_extra_prompt = String(merged.persona.private_extra_prompt ?? "").trim().slice(0, 300);
  merged.persona.group_extra_prompt = String(merged.persona.group_extra_prompt ?? "").trim().slice(0, 300);

  if (!path.isAbsolute(merged.state_db_path) && merged.state_db_path !== ":memory:") {
    merged.state_db_path = path.resolve(baseDir, merged.state_db_path);
  }
  if (!path.isAbsolute(merged.kb_sqlite_path)) {
    merged.kb_sqlite_path = path.resolve(baseDir, merged.kb_sqlite_path);
  }
  if (!path.isAbsolute(merged.agy.empty_cwd)) {
    merged.agy.empty_cwd = path.resolve(baseDir, merged.agy.empty_cwd);
  }
  if (!path.isAbsolute(merged.stickers.dir)) {
    merged.stickers.dir = path.resolve(baseDir, merged.stickers.dir);
  }
  if (!path.isAbsolute(merged.diary.dir)) {
    merged.diary.dir = path.resolve(baseDir, merged.diary.dir);
  }
  if (merged.web.backup_latest_path && !path.isAbsolute(merged.web.backup_latest_path)) {
    merged.web.backup_latest_path = path.resolve(baseDir, merged.web.backup_latest_path);
  }

  return merged;
}
