# WA2 脱敏归档总览

本目录为《白色相簿2》（小木曾雪菜）AI 角色扮演与日记系统的全栈工程归档，包含从原始语料、只读知识库、Node.js/TypeScript 服务端到 Android 客户端的完整链路。

## 目录结构

| 子目录 | 角色定位 | 核心技术栈 | 详细文档 |
| :--- | :--- | :--- | :--- |
| [游戏解包文本-知识库](./游戏解包文本-知识库/README.md) | 上游原始语料与解包校验档案（33 篇文档 / 323 场景） | JSONL / YAML / 纯文本 | [查看 README](./游戏解包文本-知识库/README.md) |
| [wa2-kb](./wa2-kb/README.md) | 通用只读知识库构建流水线与检索 SDK/CLI | Python / SQLite + FTS5 / Float16 向量 | [查看 README](./wa2-kb/README.md) |
| [dsh-wa2-qq-rp](./dsh-wa2-qq-rp/README.md) | QQ 角色扮演、伪日记与 Web 控制台服务端（支持 Cordis 插件与独立运行） | TypeScript / Node.js / OneBot v11 WS / SQLite | [查看 README](./dsh-wa2-qq-rp/README.md) |
| [yukisai-app](./yukisai-app/README.md) | 配套 Android 客户端「Yukisai」，支持日记同步、对话与云端控制台 | Kotlin / Jetpack Compose / Gradle | [查看 README](./yukisai-app/README.md) |

## 模块协作关系

```text
游戏解包文本-知识库 (raw_unpacked)
        │
        ▼  [wa2-kb 构建流水线：切分 -> LLM 标注 -> Embedding -> SQLite]
wa2-kb (dist/wa2_kb.sqlite / cache/smoke_pilot.sqlite)
        │
        ▼  [只读挂载 kb_sqlite_path]
dsh-wa2-qq-rp (Bot 网关 + 记忆/日记引擎 + HTTPS Web/API)
        ▲
        │  [HTTPS + Bearer Token 同步与对话]
yukisai-app (Android 客户端)
```

## 脱敏与使用提示

- `wa2-kb`、`dsh-wa2-qq-rp`、`yukisai-app` 三个代码仓已完成脱敏归档：已移除真实 API 密钥（`.env`）、Android 发布签名私钥（`keystore/` 与 `keystore.properties`）、真实服务器 IP 与自定义端口、个人账号 ID、本机绝对路径、构建缓存以及阶段开发日志。
- 若需在本地或服务器重新运行对应项目，请分别参考各子目录中的占位模板完成配置：
  - `wa2-kb/.env.example`（在线标注与 Embedding API 密钥）
  - `dsh-wa2-qq-rp/config.example.yaml` 与 `config.yaml`（QQ 号、后端模型密钥环境变量、OneBot/Web 令牌）
  - `yukisai-app/keystore.properties.example`（Android Release 签名配置）
