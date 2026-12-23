# dsh-wa2-qq-rp

小木曾雪菜（WHITE ALBUM2）QQ 角色扮演与每日伪日记服务端插件，支持作为 DSH（Cordis）插件加载，也支持纯 Node.js 独立进程运行，并提供 OneBot v11 WebSocket 接入与带鉴权的 Web 管理控制台 / 移动端同步 API。

## 目录结构

```text
dsh-wa2-qq-rp/
├── src/
│   ├── index.ts                # Cordis / DSH 极薄插件壳（注册生命周期与卸载清理）
│   ├── standalone.ts           # 免宿主独立运行入口（生产推荐）
│   ├── cli.ts                  # 本地交互式试聊 CLI（local_mock 模式）
│   ├── runtime.ts              # 核心运行时总控（网关、调度、模型探测、热更新）
│   ├── config.ts               # 配置合并与安全范围校验（config.yaml + DEFAULT_CONFIG）
│   ├── types.ts                # 全局配置、消息与状态类型定义
│   ├── kb/                     # wa2-kb SQLite 只读检索封装（FTS5 + Float16 余弦检索）
│   ├── gateway/                # 去抖合窗队列、斜杠指令解析、图片/语音处理与 QQ 表情映射
│   ├── pipeline/               # 意图路由、Sticky 槽位与噩梦层概率门控、/wa2 考据问答
│   ├── prompt/                 # Token 预算编排与多轮/增量 Prompt 构建
│   ├── output/                 # 拟人分句发送、私聊防称呼（春希）拦截、表情包触发
│   ├── memory/                 # 长期记忆压缩、群聊物理隔离记忆、人设演化服务
│   ├── diary/                  # 每日伪日记生成与晚安触发逻辑
│   ├── tools/                  # 受控联网搜索、SSRF 防护网页读取、定时提醒、Bangumi 同步
│   ├── transport/              # LocalMock 与 OneBot v11 WebSocket（含 TLS 与心跳探测）
│   ├── db/                     # SQLite 动态状态持久化（对话、记忆、提醒、审计）
│   └── web/                    # Web 控制台 HTML UI、REST/SSE 接口、封面安全代理与 ZIP 打包
├── tests/                      # Vitest 单元测试与全链路回归测试套件
├── deploy/                     # Linux systemd 单元、TLS 生成、在线热备与 AES-256 加密迁移脚本
├── scripts/
│   └── migrate_diarium.py      # Diarium 历史日记无损迁移至 YukisaiDiary 格式脚本
├── config.yaml                 # 运行配置（默认指向 ../wa2-kb/cache/smoke_pilot.sqlite）
├── config.example.yaml         # 带完整中文注释的配置模板
├── cordis.patch.yml            # DSH bundle 挂载声明
├── package.json                # 脚本与依赖定义（Node.js ^22.19.0 || >=24.0.0）
└── tsconfig.json / vitest.config.ts
```

## 快速开始

### 1. 安装依赖与验证

```powershell
npm install
npm run typecheck
npm run build
npm test
```

> 默认测试配置中的 `kb_sqlite_path` 指向 `../wa2-kb/cache/smoke_pilot.sqlite`，与同级 `wa2-kb` 目录直接配套可用。

### 2. 配置说明

1. 参考 `config.example.yaml` 修改 `config.yaml`：
   - `owner_qq`：Bot 主人 QQ 号。
   - `kb_sqlite_path`：只读知识库路径（正式部署建议改为 `../wa2-kb/dist/wa2_kb.sqlite` 或服务器实际路径）。
   - `transport.mode`：本地体验使用 `local_mock`；接入 QQ 协议端使用 `onebot_ws` 并设置强 `bearer_token`。
   - `web`：启用后可为 Web 控制台与 Yukisai App 提供后端接口，请务必配置 `auth_token`、`login_password` 及 TLS 证书路径。
2. 敏感密钥建议通过环境变量注入（避免明文写入配置文件）：
   - `PRIMARY_LLM_API_KEY`（当 `agy.provider = "openai_compat"` 时使用）
   - `DEEPSEEK_API_KEY`（意图路由 `router` 模型）
   - `EMBED_API_KEY` / `VISION_API_KEY`（向量检索与识图模型）
   - `BANGUMI_ACCESS_TOKEN`（Bangumi 追番读写令牌）

### 3. 运行方式

```powershell
# 本地命令行交互试聊（无需 QQ 客户端）
npm run cli

# 独立服务端模式启动
npm run start:standalone
```

## 部署与备份脚本说明

- `deploy/wa2-dsh-bot.service`：systemd 常驻服务模板（默认运行 `dist/standalone.js`）。
- `deploy/backup_wa2_state.sh` + `wa2-backup.timer`：使用 `sqlite3 .backup` + `PRAGMA integrity_check` 执行一致性热备（严禁直接 `cp` 活跃数据库）。
- `deploy/pack_migration.sh` / `restore_migration.sh`：通过 `WA2_MIGRATION_PASSPHRASE` 对数据、配置、TLS 证书与凭据做 AES-256-CBC 加密迁移。
- `deploy/pull_backup_windows.ps1`：Windows 端通过 SSH 拉取备份与增量同步日记的模板脚本（使用前请填入实际服务器地址与目录）。
