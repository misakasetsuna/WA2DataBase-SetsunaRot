export type MessageScope = "owner_private" | "group_rp" | "owner_qa" | "group_qa";

export type MessageSegment =
  | { type: "text"; text: string }
  | { type: "face"; id: number | string }
  | { type: "image"; url?: string; file?: string; md5?: string; data?: Buffer }
  | { type: "mface"; url?: string; file?: string; md5?: string; summary?: string; data?: Buffer }
  | { type: "record"; file?: string; url?: string }
  | { type: "reply"; id: string }
  | { type: "at"; qq: string };

export interface IncomingMessage {
  messageId: string;
  chatType: "private" | "group";
  userId: string;
  groupId?: string;
  selfId?: string;
  isMentionBot?: boolean;
  replyMessageId?: string;
  nickname?: string;
  segments: MessageSegment[];
  timestampMs: number;
  rawText?: string;
}

export interface OutgoingMessage {
  chatType: "private" | "group";
  userId?: string;
  groupId?: string;
  text: string;
  replyToMessageId?: string;
  atUserId?: string;
  faceId?: number;
  stickerFile?: string;
  stickerBase64?: string;
  stickerName?: string;
  isRp?: boolean;
}

export interface TransportStatus {
  mode: "local_mock" | "onebot_ws";
  running: boolean;
  connectedClients: number;
  lastHeartbeatAt?: string | null;
  disconnectedSince?: string | null;
  edgeOfflineAlert?: boolean;
  qqOnline?: boolean | null;
  qqGood?: boolean | null;
  qqOfflineAlert?: boolean;
  details?: Record<string, unknown>;
}

export interface MessageTransport {
  onMessage(handler: (msg: IncomingMessage) => void | Promise<void>): () => void;
  sendMessage(msg: OutgoingMessage): Promise<string | void>;
  start(): Promise<void>;
  stop(): Promise<void>;
  getStatus(): TransportStatus;
}

export interface ProcessedMessage {
  original: IncomingMessage;
  text: string;
  hasMedia: boolean;
  isVoice: boolean;
  imageCaptions: Array<{ md5: string; caption: string; fromCache: boolean }>;
}

export type ParsedCommand =
  | { kind: "wa2"; query: string; useAgy: boolean }
  | { kind: "qa"; action: "on" | "off" }
  | { kind: "diary_now" }
  | { kind: "status" }
  | { kind: "reset_sticky" };

export interface MergedTurnBatch {
  scope: MessageScope;
  sessionKey: string;
  userId: string;
  groupId?: string;
  nickname?: string;
  replyToMessageId?: string;
  messages: ProcessedMessage[];
  mergedText: string;
  hasMedia: boolean;
  mediaUrl?: string | null;
  isVoice: boolean;
  startedAtMs: number;
  flushedAtMs: number;
}

export interface ReminderAction {
  type: "none" | "create" | "list" | "cancel";
  text?: string;
  time_expr?: string;
  ambiguous?: boolean;
}

export type BangumiSubjectTypeName = "anime" | "book" | "game" | "music" | "real";
export type BangumiCollectionStatus = "wish" | "collect" | "doing" | "on_hold" | "dropped";

export interface BangumiAction {
  type:
    | "none"
    | "mark_episode"
    | "update_collection"
    | "list_watching"
    | "get_progress"
    | "search_subject";
  title?: string;
  subject_type?: BangumiSubjectTypeName;
  episode_start?: number;
  episode_end?: number;
  collection_status?: BangumiCollectionStatus;
  rate?: number;
  comment?: string;
  confirm_choice?: number;
}

export interface RouterDecision {
  need_scene_rag: boolean;
  search_keywords: string[];
  semantic_query: string;
  topic_shifted: boolean;
  is_goodnight_intent: boolean;
  nightmare_relevance: 0 | 1 | 2;
  direct_nightmare_inquiry: boolean;
  target_emotion: string;
  need_web_search: boolean;
  web_query: string;
  reminder_action: ReminderAction;
  bangumi_action: BangumiAction;
}

export type StickySlotType = "lorebook" | "scene";

export interface StickySlotRecord {
  slot_key: string;
  scope: string;
  slot_type: StickySlotType;
  ref_id: string;
  title: string;
  content: string;
  priority: number;
  remaining_turns: number;
  updated_at: string;
}

export interface PluginConfig {
  owner_qq: string;
  phase4_enabled: boolean;
  allowed_groups: string[];
  group_daily_agy_limit: number;
  kb_sqlite_path: string;
  state_db_path: string;
  transport: {
    mode: "local_mock" | "onebot_ws";
    local_mock: {
      http_enabled: boolean;
      http_port: number;
    };
    onebot_ws: {
      host: string;
      port: number;
      path: string;
      bearer_token: string;
      tls_cert_path: string;
      tls_key_path: string;
      heartbeat_interval_ms: number;
      offline_alert_ms: number;
    };
  };
  web: {
    enabled: boolean;
    host: string;
    port: number;
    tls_cert_path: string;
    tls_key_path: string;
    auth_token: string;
    login_password: string;
    backup_latest_path: string;
    max_failed_attempts: number;
    lockout_ms: number;
  };
  gateway: {
    debounce_ms: number;
    max_window_ms: number;
    qa_ttl_ms: number;
    group_ring_buffer_size: number;
  };
  vision: {
    enabled: boolean;
    base_url: string;
    api_key: string;
    api_key_env: string;
    model: string;
    timeout_ms: number;
    fallback_caption: string;
  };
  embedding: {
    base_url: string;
    api_key: string;
    api_key_env: string;
    model: string;
  };
  alerts: {
    edge_offline_minutes: number;
  };
  postcheck: {
    forbid_haruki_in_private: boolean;
  };
  persona: {
    custom_nickname: string;
    private_extra_prompt: string;
    group_extra_prompt: string;
    evolution_enabled: boolean;
    evolution_mode: "auto" | "review";
  };
  owner_tools: {
    web_search_enabled: boolean;
    reminders_enabled: boolean;
    url_reader_enabled: boolean;
    bangumi_enabled: boolean;
  };
  bangumi: {
    access_token: string;
    access_token_env: string;
    base_url: string;
    timeout_ms: number;
  };
  delivery: {
    split_enabled: boolean;
    delay_scale: number;
    qq_face_enabled: boolean;
  };
  prompt: {
    max_tokens: number;
    recent_window_turns: number;
  };
  retrieval: {
    lorebook_budget_tokens: number;
    scene_top_k: number;
    vector_enabled: boolean;
  };
  phase4: {
    wake_prefixes: string[];
    group_qa_enabled: boolean;
    group_stickers_enabled: boolean;
    group_nightmare_enabled: boolean;
    group_rp_cooldown_sec: number;
    group_qa_cooldown_sec: number;
    group_context_messages: number;
  };
  router: {
    base_url: string;
    api_key_env: string;
    model: string;
    timeout_ms: number;
  };
  sticky: {
    default_turns: number;
    max_scenes: number;
    max_lorebooks: number;
  };
  nightmare: {
    prob_rel0: number;
    prob_rel1: number;
    prob_rel2: number;
  };
  agy: {
    mode: "mock" | "cli";
    provider: "agy_cli" | "openai_compat";
    api_base_url: string;
    api_key_env: string;
    model: string;
    group_model: string;
    diary_model: string;
    empty_cwd: string;
    session_reuse_enabled: boolean;
    max_reuse_gap_minutes: number;
    max_reuse_gap_ms: number;
    max_reuse_turns: number;
    print_timeout_sec: number;
    low_quota_alert_percent: number;
  };
  stickers: {
    enabled: boolean;
    dir: string;
    trigger_prob: number;
  };
  diary: {
    dir: string;
    auto_goodnight_enabled: boolean;
    fallback_hour_cst: number;
    min_turns: number;
    append_min_turns: number;
    include_setsuna_note: boolean;
  };
  memory: {
    window_turns: number;
    compress_threshold_turns: number;
  };
  reminders: {
    poll_interval_ms: number;
  };
  audit: {
    retention_days: number;
  };
}
