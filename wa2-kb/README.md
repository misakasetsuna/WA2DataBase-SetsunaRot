# wa2-kb

《白色相簿2》（WHITE ALBUM2）通用只读知识库构建流水线与检索 SDK/CLI，将原始剧本、数字小说、广播剧、访谈与世界书条目打包为单文件 SQLite 知识库（`dist/wa2_kb.sqlite`），供下游对话与考据系统零耦合只读检索。

## 目录结构

```text
wa2-kb/
├── wa2_kb/                 # 只读检索 SDK 与 CLI（Python 包）
│   ├── retriever.py        # WA2KnowledgeBase：SQLite URI 只读挂载 + FTS5 + 内存 Float32 余弦检索 + RRF
│   └── cli.py              # 命令行查询入口（stats / search / song / lorebook / neighbors）
├── scripts/                # 离线建库与评测流水线脚本
│   ├── chunk_scenes.py     # 确定性 DP 二次细切（保留双语对齐与行级 intimate 边界隔离）
│   ├── llm_client.py       # 可插拔 LLM 客户端（支持 agy_cli 与 openai_compat）
│   ├── annotate_chunks.py  # 切片摘要、知识边界（FIRSTHAND/HEARD_LATER/UNSEEN）与雪菜风格句抽取
│   ├── validate_lorebook.py# 校验 04a_canon_anchors.yaml 与 04b_lorebook.yaml
│   ├── compute_embeddings.py# 预计算 Float16 L2 归一化向量（支持 --mock 离线哈希模式）
│   ├── build_sqlite.py     # 构建单文件 SQLite + FTS5（scenes / lorebook / style_lines / songs / canon_anchors）
│   └── eval_kb.py          # 44 题自动化回归与性能/体积门禁评测
├── dist/                   # 最终交付产物
│   ├── wa2_kb.sqlite       # 全量只读知识库（2,752 场景向量 + 1,075 风格句向量）
│   └── wa2_kb.sha256       # 数据库校验摘要
├── cache/                  # 流水线中间产物、世界书源文件与 30 场景冒烟库（smoke_pilot.sqlite）
├── eval/                   # 44 题评测集（phase1_eval_set.json）与最近评测报告（last_eval_report.md）
├── config.yaml             # 切分、标注枚举与风格句清洗配置
└── .env.example            # API 环境变量模板
```

## 快速开始（只读检索）

### 环境要求
- Python 3.11+
- 依赖包：`numpy`、`pyyaml`（可选安装 `jieba` 以启用精确中文分词，未安装时自动使用内置 CJK 二元分词兜底）

### 常用 CLI 查询

```powershell
# 查看默认全量库（dist/wa2_kb.sqlite）统计与向量内存占用
python -m wa2_kb.cli stats

# 仅在 L1_REALITY 层检索剧情，并对亲密片段开启正文硬掩码
python -m wa2_kb.cli search "成田机场 粉雪" --layers L1_REALITY --mask-intimate

# 检索剧中实存歌曲（默认隔离 out_of_universe 与日文歌词）
python -m wa2_kb.cli song "WHITE ALBUM" --layers L1_REALITY

# 触发 1 跳有限递归 Lorebook 扫描
python -m wa2_kb.cli lorebook "去成田机场送别和纱" --layers L1_REALITY --max-hops 1 --budget 450

# 展开相邻剧情切片（通过 --db 可切换为冒烟库 cache/smoke_pilot.sqlite）
python -m wa2_kb.cli --db cache/smoke_pilot.sqlite neighbors ic_0001_c01 --window 1 --include-ja
```

## 重建知识库流水线（可选）

若需重新调用 LLM 标注或在线 Embedding API，请先复制 `.env.example` 为 `.env` 并填入真实密钥（`LLM_API_KEY`、`EMBED_API_KEY`），同时在 `config.yaml` 中将 `raw_unpacked_dir` 设为本地 `raw_unpacked` 目录路径：

```powershell
python scripts/chunk_scenes.py
python scripts/annotate_chunks.py --pilot 0 --allow-full --backend openai_compat --concurrency 10
python scripts/compute_embeddings.py
python scripts/build_sqlite.py
python scripts/eval_kb.py
```
