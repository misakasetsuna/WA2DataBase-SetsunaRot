# Yukisai Bot（小木曾雪菜 24h AI 伴侣）详细运行逻辑与系统架构说明

> 本文档完整梳理 `yukisai-bot`（原 `dsh-wa2-qq-rp`）从消息接入、意图路由、双轨记忆检索、工具调度、Prompt 拼装、多引擎推理到后置校验与异步沉淀的端到端运行逻辑。  
> 文档内容已全面脱敏，可直接作为项目架构文档随开源仓库发布。

---

## 一、整体双云与多端协同拓扑

系统采用 **“国内协议边缘 + 海外大脑 + 原生安卓 App + 电脑端冷备”** 四端解耦架构，核心大脑仅依赖 Node.js 22 内置 `node:sqlite`，生产常驻内存 **`70–125 MB`**：

```mermaid
flowchart LR
    subgraph Domestic["国内边缘节点 (QQ 协议端)"]
        QQ["QQ 私聊 / 白名单群"] <--> LLBot["LLBot 9.0.13 (systemd 24h)\n仅监听 127.0.0.1:3080"]
    end

    subgraph Brain["海外核心大脑 (Node.js 22 standalone)"]
        WS["OneBot v11 Reverse WS\n(:33180)"]
        WEB["HTTPS API & 控制台\n(:33181, Cookie + Bearer)"]
        RT["Wa2BotRuntime\n核心编排引擎"]
        KB[("wa2_kb.sqlite\n只读原著知识库\nFTS5 + bge-m3 向量")]
        DB[("wa2_state.sqlite\n读写记忆/日记/提醒/追踪")]
        RELAY["sync_relay/\n明文日记中转区"]
    end

    subgraph Client["个人终端"]
        APP["Yukisai 原生安卓 App\n(明文日记 / 备用聊天 / 控制台)"]
        PC["个人电脑定时脚本\n(数据库热备 + 日记归档)"]
    end

    LLBot <-->|"出站反向 WS + Bearer"| WS
    WS <--> RT
    WEB <--> RT
    RT --> KB
    RT <--> DB
    WEB <--> RELAY
    APP <-->|"HTTPS + TOFU 自签证书"| WEB
    PC -->|"SSH/SCP 每日增量拉取"| DB
    PC -->|"增量拉取"| RELAY
```

**双通道共享同一大脑**：QQ（通过 OneBot WS）与 Yukisai App Tab 2（通过 `POST /api/v1/chat/send`）共用同一套 `Wa2BotRuntime.executeRpPipeline()`、同一张 `rp_turns` 表与同一个长周期会话。QQ 正常时两边无缝接力；即使 QQ 协议端失效，App 仍可 24 小时满血对话。

---

## 二、消息处理端到端生命周期（7 层流水线）

```mermaid
flowchart TD
    A["收到消息 (QQ OneBot / App HTTP)"] --> B["第 1 层：权限网关 & 群聊唤醒闸门\n(非 Owner 私聊/非白名单群 0 成本丢弃)"]
    B --> C{"群聊是否显式唤醒?"}
    C -- "否 / 冷却期" --> C1["仅存纯文本/[图片]占位进 RingBuffer\n0 识图 · 0 检索 · 0 调模型"]
    C -- "是 / Owner 私聊" --> D["第 2 层：富媒体识图 & 指令即时分流\n(MD5 缓存 + chat_media 落盘)"]
    D --> E{"是否 /wa2 /qa 等指令?"}
    E -- "是" --> E1["独立考据/运维通道\n物理不碰 RP 记忆与日记"]
    E -- "否" --> F["防抖合并队列 (4s 防抖 / 12s 封窗)\n+ 串行互斥锁"]
    F --> G["第 3 层：副手联合意图路由 (DeepSeek/自定义 API)\n一次性输出 12 项结构化 JSON"]
    G --> H["第 4 层：原著双轨检索 + 粘性槽 + 噩梦阀\n& 跨月私人记忆召回 (仅私聊)"]
    H --> I["第 5 层：Owner 专属工具链\n(联网 / 读网页 / 定时提醒 / Bangumi)"]
    I --> J["第 6 层：8 区块 Prompt 精算 (<=8000 tokens)\nFull 全量包 或 --resume 增量 Delta 包"]
    J --> K["主大脑生成 (Antigravity CLI 或 OpenAI 兼容 API)\n故障自动降级副手兜底"]
    K --> L["第 7 层：后置禁名校验 + 书名号保护拆句\n+ 拟真停顿 + 条件表情包投递"]
    L --> M["落库 rp_turns + 审计账单 + 提示词透视\n+ 异步触发压卡 / 画像整理 / 默契复盘 / 晚安日记"]
```

---

### 第 1 层：权限网关与群聊零浪费闸门（`src/gateway/gateway.ts`）

1. **硬白名单拦截**：
   - 私聊：仅 `userId === owner_qq` 放行，其余陌生人私聊 0 成本静默丢弃。
   - 群聊：`phase4_enabled` 关闭或不在 `allowed_groups` 白名单内，0 成本静默丢弃。
2. **群聊先判唤醒、后调识图（防烧额度）**：
   - 先用纯文本提取函数 `extractPlainTextForGate()` 零成本判定：是否 `/wa2` 或引用 `[考据]`、是否 `@bot` / 引用机器人 RP 消息 / 命中唤醒前缀（`/rp `、`#雪菜 `）、是否处于单群 RP 冷却（默认 8s）或单人考据冷却（默认 15s）。
   - **未唤醒或冷却中的群消息**：只将纯文本（图片仅记 `[图片]` 占位）压入内存 `GroupRingBuffer`（保留最近 45 条作前情参考），**严格 0 次调用识图 API、0 次调用 LLM**。
   - **真正唤醒后**：才进入富媒体识图与后续流水线。

---

### 第 2 层：富媒体预处理、防抖合并与指令分流

1. **富媒体与识图（`src/gateway/mediaProcessor.ts`）**：
   - QQ 表情映射为语义文本；语音转为提示让对方打字；
   - 图片先算 MD5 查 `image_caption_cache`（命中零重复调用），未命中时由 VPS 下载图片字节转 Base64 发给识图模型（绕过 QQ Referer 防盗链），同时将图片持久化到 `data/chat_media/` 并记录 `media_url` 供 Yukisai App 同步显示真实图片气泡。
2. **指令即时分流（跳过防抖）**：
   - `/wa2 <问题>`、`/qa on|off`（Owner 多轮考据，15 分钟无活动自动回退 RP）、`/diary now`、`/reset_sticky`、`/status`。
   - 群聊 `/wa2` 强制走副手模型并发处理（0 主大脑额度消耗），且考据链路**物理隔离**，绝不污染 `rp_turns`、`rp_memory_cards`、`diaries` 与 `sticky_slots`。
3. **防抖合并队列（`src/gateway/debounceQueue.ts`）**：
   - 连发多条短消息时等待 `4000ms`（最长强制封窗 `12000ms`）合并成同一轮对话；同会话加串行互斥锁，防止并发乱序抢答。

---

### 第 3 层：副手联合意图路由（`src/pipeline/router.ts`）

每轮 RP 消息先发给副手 LLM（默认 DeepSeek，支持在 App/网页热切换为任意 OpenAI 兼容 API），输入包含：**当前北京时间与星期 + 最近 5 轮对话 + 当前粘性槽标题 + 本轮消息**，一次性输出 12 项严格 JSON：

| 路由字段 | 作用 |
| :--- | :--- |
| `need_scene_rag` / `search_keywords` / `semantic_query` | 决定是否检索 `wa2_kb.sqlite` 原著库与跨月私人记忆 |
| `topic_shifted` | 话题明显切换时加速衰减旧粘性槽、刷新长会话上下文 |
| `is_goodnight_intent` | 识别道晚安意图，私聊聊满轮数自动触发阶段一日记初稿 |
| `nightmare_relevance (0/1/2)` & `direct_nightmare_inquiry` | 驱动 L2 噩梦情绪阀概率判定 |
| `target_emotion` | 控制台词库风格示例检索、拆句节奏与表情包情绪匹配 |
| `need_web_search` & `web_query` | **仅私聊**：聊到新模型/热点/天气/未知新词时主动触发联网 |
| `reminder_action` (`create/list/cancel`) | **仅私聊**：默认北京时间，弹性时间自动拍板，隐式查安排/删提醒 |
| `bangumi_action` (`mark_episode/update_collection/list_watching/get_progress/search_subject`) | **仅私聊**：问“看什么番/有啥更新”自动隐式拉在看表；说“点一下”留空集数自动标下一集 |

> **代码层硬护栏**：非 `owner_private` 作用域下，无论路由器输出什么，代码层强制把 `need_web_search`、`reminder_action`、`bangumi_action` 全部置空禁用。

---

### 第 4 层：双轨知识库检索、粘性槽与噩梦阀

1. **只读原著库（`src/kb/kbReader.ts`）**：
   - 在 `wa2_kb.sqlite` 上执行 SQLite FTS5 + `bge-m3` float16 余弦向量混合检索（可一键降级纯 FTS5 零 Embedding 消耗），召回原子世界书（`lorebook_entries`）、原著场景（`scene_chunks`）与情绪匹配的雪菜台词示例（`style_lines`）。
2. **4–6 轮粘性记忆槽（`src/pipeline/stickyAndNightmare.ts`）**：
   - 命中的关键设定与原著场景写入 `sticky_slots` 表，默认保持 5 轮衰减，防止多轮深聊原著话题时“下一句就失忆”。
3. **噩梦情绪阀（`NightmareValve`）**：
   - `rel=0`（普通闲聊）默认 5%、`rel=1`（轻触伤痛/雪/机场）15%、`rel=2`（强相关）60%、直接追问 100% 放行；命中后检索并注入 L2 噩梦碎片，同时在群聊可独立开关。

---

### 第 5 层：Owner 专属工具链（100% 仅限 `owner_private`）

1. **受控免 Key 多源联网（`src/tools/webSearch.ts`）**：
   - 可选 Tavily API Key → 默认免 Key **DuckDuckGo HTML** → **DuckDuckGo Lite** → **中文维基百科 API** 逐级兜底；提取前 5 条浓缩为 `<= 900` 字客观参考块注入本轮 Prompt，用完即焚绝不写库。
2. **自动读网页（`src/tools/urlReader.ts`）**：
   - 自动识别消息中的 URL → 严格 SSRF 防护（拦截私网 IP / localhost / DNS 重绑定）→ Tier 1 静态抓取 → 遇到 SPA 动态页自动切 Tier 2 云端渲染（`r.jina.ai` / `markdown.new`）→ 副手浓缩为 `<= 800` 字摘要。
3. **智能定时提醒（`src/tools/reminderService.ts`）**：
   - 全程默认北京时间（`Asia/Shanghai`），模糊时间自动拍板落库（如上午 09:00 / 晚上 20:00）；
   - 取消提醒采用 **4 级智能匹配**：`#ID` 精确命中 → 去虚词双向包含 → 内容+日期 2-gram 打分 → 仅剩 1 条待触发直接命中，支持 `"ALL"` 全部取消；
   - 后台每 30 秒轮询 `reminders` 表，到点调用主大脑生成自然雪菜口语提醒（禁发表情包）并写入 `rp_turns`。
4. **Bangumi 追番管家（`src/tools/bangumiService.ts`）**：
   - 直连 Bangumi 官方 REST API v0；
   - 查在看时以 4 并发拉取每部番的个人分集状态，按当前北京日期比对每集 `airdate`，精准区分 **「已更新未看」** 与 **「已追平最新」**，总话数取 `max(正篇分集数, 元数据eps)`；
   - 标集支持 **3 级在看匹配**（精确 → 子串 → 有序子序列如“暗少”→《某暗部的少女共栖》）+ **分季连号自动映射**（`sort` 未命中自动回退季内序号 `ep`）+ **无集数自动标第一集未看**；
   - 封面通过 `/api/v1/bangumi/cover` 安全代理（严格仅放行 `https://lain.bgm.tv/` + 磁盘缓存），国内手机免梯秒开。

---

### 第 6 层：长时记忆、默契自进化与 8 区块 Prompt 精算

#### 6.1 四级私人记忆体系（均仅限 `owner_private`）
1. **活跃原文窗口**：最近 12 轮未归档 `rp_turns` 原文；
2. **近期事件卡**：最新 4 张 `rp_memory_cards`（保持近几天连贯）；
3. **跨月/跨年话题回忆**：根据路由器关键词实时检索 SQLite 历史 `rp_memory_cards` 与 `diaries` 正文，按多词命中 + 标签/标题 + 重要度打分，召回最多 3 条跨期旧回忆（**Full 全量包与长会话 Delta 增量包均会注入**）；
4. **长期个人画像**：`user_profile_facts` 最多 18 条（`weight >= 90` 为用户置顶锁定，每周自动整理绝对不删）。

> **【绝对日期铁律】**：记忆压卡、每周画像整理与默契复盘均注入当前北京基准日期（含星期），严禁写入“明天/下周/昨天”等相对时间词，一律换算为绝对日期或省略时间副词。

#### 6.2 双层人设自进化（`src/memory/personaEvolutionService.ts`）
- **底层锁死**：`STATIC_PERSONA_OWNER_PRIVATE`（TE + MAS 后真实雪菜性格、禁称春希红线、去客服腔底线）**永不被自动修改**；
- **上层「相处默契」**：每周自动异步复盘近 7 天对话与记忆卡（也支持随时手动触发），提炼最多 **15 条 / `<= 650` 字**的「语气默契 / 共同梗 / 相处偏好 / 避雷点」，支持 `auto`（自动生效）与 `review`（先进待审核列表）双模式，`pinned = 1` 条目永久保护不被淘汰。

#### 6.3 8 区块精算 Prompt 与长会话复用（`src/prompt/promptBuilder.ts`）
- 按严格优先级组装 8 个区块（硬封顶 `<= 8000` tokens）：
  1. `ANTI_TOOL_SHELL`（防工具纯文本输出铁律）
  2. 静态人设 + 专属微调 + 生效默契层 + 原著时间线锚点（1150 tokens）
  3. 长期画像 + 近期 4 张卡 + 跨期回忆（1100 tokens；群聊替换为双层群记忆）
  4. 粘性槽 + 世界书 + 原著场景 + 联网/网页/提醒/Bangumi 实时状态（2600 tokens）
  5. 可选 L2 噩梦碎片（400 tokens）
  6. 情绪匹配雪菜台词示例（400 tokens）
  7. 最近对话原文窗口（2000 tokens）
  8. Depth 1 动态导演注 `[Author's Note]`（当前北京时间、间隔时长、情绪基调、禁名提醒）
- **长周期会话复用与多引擎切换（`src/llm/agyClient.ts`）**：
  - `provider = "agy_cli"`：支持 360 分钟 / 25 轮内 `--resume` 增量 Delta 复用（高 KV 缓存命中，满轮或写完日记自动压缩换档）；
  - `provider = "openai_compat"`：无状态直连任意 OpenAI 兼容 `/chat/completions`，随时无缝替代 `agy`；
  - 任意主大脑超时或故障，自动降级副手模型顶替回复，确保不失联。

---

### 第 7 层：后置校验、拟真投递与全链路可观测

1. **后置安全校验（`src/output/postCheck.ts`）**：
   - 清理 Markdown 粗体/列表等出戏格式；
   - 私聊硬拦截“春希/春希君/春希くん/北原”，一旦命中自动触发无痕改写，并标记下一轮强制刷新 `agy` 会话防止惯性复发。
2. **拟真拆句与投递节奏（`src/output/deliveryPacer.ts`、`src/output/stickerEngine.ts`）**：
   - 拆句器维护成对符号栈（`《》「」『』（）()【】“”‘’"`），**括号/书名号内的 `！?。` 严禁切分**（避免劈断《学生会也有洞！》等标题）；
   - 按情绪拆分多气泡并模拟真人打字停顿（可调倍率 `0–2.0`）；
   - 条件表情包引擎仅在普通 RP 且非沉重语境下按概率补发匹配情绪标签的自传表情包（考据/提醒/系统通知 0 触发）。
3. **审计与提示词透视**：
   - 写入 `rp_turns`、`audit_logs`（带精确北京时间、模型、Token、耗时）；
   - 全链路 3 大通道（主大脑 / 副手含联网 / 识图）每次调用异步写入滚动表 `llm_prompt_traces`（自动限容保留最近 150 条，绝不落盘 API Key 或 Base64 图片字节），供 Yukisai App 与网页端随时透视。

---

## 三、后台异步与定时任务汇总

| 任务 | 触发时机 | 核心逻辑 |
| :--- | :--- | :--- |
| **滑动窗口压卡** | `rp_turns` 未归档 > 12 轮 | 异步调用副手浓缩滑出对话为 `rp_memory_cards` + 提炼长期 `user_profile_facts`（强制绝对日期） |
| **每周画像整理** | 距上次 >= 7 天且画像 >= 14 条 | 异步合并去重、清理过时一次性日程、清洗相对时间；事务保护 `weight >= 90` 置顶项 |
| **每周默契自进化** | 距上次 >= 7 天且近 7 天私聊 >= 15 条 | 异步复盘提炼 `persona_evolution_notes`（上限 15 条，保护 `pinned = 1`） |
| **两阶段每日日记** | 晚安意图 / 凌晨 04:00 逻辑日兜底 / 手动触发 | **阶段一**：仅生成第一人称流水账初稿 `V1`（`stage=draft`）；**阶段二**：用户在 App 修改补充为 `V2` 后手动点「生成雪菜小记」，后端对比 `V1` 与 `V2` 喂给雪菜生成小记并把补写新事沉淀进记忆卡 |
| **定时提醒轮询** | 每 30 秒 | 扫描到期 `pending` 提醒，调主大脑发自然口语提醒（循环提醒自动滚次日） |
| **每日热备与电脑拉取** | 每日 04:30 `wa2-backup.timer` | SQLite 在线 `.backup` + `PRAGMA integrity_check=ok` 打包；Windows 定时脚本拉回备份并增量同步 `sync_relay/` 明文日记 |

---

## 四、群聊 100% 物理隐私隔离清单

| 数据资产 | Owner 私聊 (`owner_private`) | 白名单群聊 (`group_rp`) |
| :--- | :---: | :---: |
| `user_profile_facts`（个人画像） | ✅ 读写 | ❌ 物理零读取 |
| `rp_memory_cards`（私聊事件卡） | ✅ 读写 | ❌ 物理零读取 |
| `diaries`（个人日记与雪菜小记） | ✅ 读写 | ❌ 物理零读取 |
| `persona_evolution_notes`（相处默契） | ✅ 读写 | ❌ 物理零读取 |
| `rp_turns (owner_private)` | ✅ 读写 | ❌ 物理零读取 |
| 联网 / 读网页 / 提醒 / Bangumi | ✅ 可用 | ❌ 代码层硬禁用 |
| `group_memory` & `group_member_memory` | ❌ 不读 | ✅ 按 `(group_id, user_id)` 独立隔离 |
| 群聊每日主大脑配额上限 | 不受限 | 超限自动降级副手，绝不抢占私聊额度 |

---

## 五、安全与防锁死设计

- **鉴权与防爆破**：`33181` 端口全接口强制 `Cookie`（确定性 HMAC + 90 天）或 `Authorization: Bearer` 鉴权，同 IP 连续 5 次失败锁定 15 分钟（`HTTP 429`）；
- **密钥零泄露**：所有外部 API Key（主大脑自定义 Key、副手 Key、识图 Key、Bangumi Token）均严格**只写不读**，仅在 VPS `0600` 权限 `.env` 文件与进程内存中流转，绝不写入 `config.yaml`、绝不在 `GET /api/v1/settings` 或提示词透视中返回明文；
- **路径与网络边界**：中转同步 `/api/v1/sync/*`、聊天图 `/api/v1/chat/media/*` 与表情包均做正则单段文件名与 `realpath` 防穿越校验；Bangumi 封面代理严格白名单仅放行 `https://lain.bgm.tv/`；网页阅读器严格拦截私网 IP 与本机回环地址。
