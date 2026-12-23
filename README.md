# 总览

本目录为《白色相簿2》（小木曾雪菜）AI 角色扮演与日记系统的全栈工程归档，包含从原始语料、只读知识库、Node.js/TypeScript 服务端到 Android 客户端的完整链路。

- 代码：Gemini Neon
- 其他：我

> 不会安装请交给AI
> 
> 如果主大脑需要用Gemini，则需要租一个墙外的服务器。
> 
> 如果想要24小时对话，则需要租一个国内的服务器。
> 
> 所有源码已给出，可自行魔改。

文本解包自：

https://tieba.baidu.com/p/11297240120?fr=frs

BV1TJCXzpEck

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

## 知识库使用示例

<p><img src="./docs/images/kb-usage-1.png" alt="知识库使用示例 1" width="820"></p>
<p><img src="./docs/images/kb-usage-2.png" alt="知识库使用示例 2" width="820"></p>
<p><img src="./docs/images/kb-usage-3.png" alt="知识库使用示例 3" width="820"></p>

## 网页控制台展示

<p><img src="./docs/images/web-console-1.png" alt="网页控制台 1" width="820"></p>
<p><img src="./docs/images/web-console-2.png" alt="网页控制台 2" width="820"></p>
<p><img src="./docs/images/web-console-3.png" alt="网页控制台 3" width="820"></p>
<p><img src="./docs/images/web-console-4.png" alt="网页控制台 4" width="820"></p>

## APP 展示

<p>
  <img src="./docs/images/app-1.jpeg" alt="APP 1" width="180">
  <img src="./docs/images/app-2.jpeg" alt="APP 2" width="180">
  <img src="./docs/images/app-3.jpeg" alt="APP 3" width="180">
  <img src="./docs/images/app-4.jpeg" alt="APP 4" width="180">
</p>
<p>
  <img src="./docs/images/app-5.jpeg" alt="APP 5" width="180">
  <img src="./docs/images/app-6.jpeg" alt="APP 6" width="180">
  <img src="./docs/images/app-7.jpeg" alt="APP 7" width="180">
</p>
