# 游戏解包文本-知识库

本目录保存《白色相簿2》（WHITE ALBUM2）标准知识库的上游原始素材与解包验收文档，作为 `wa2-kb` 构建流水线的输入语料源。

## 目录结构

- `raw_unpacked/`：标准化结构化语料目录
  - `manifest.yaml`：权威文档清单（Schema `1.3`），共索引 **33 篇文档 / 323 个原生场景**，明确标注每篇文档的 `layer`（`L1_REALITY` / `L2_NIGHTMARE` / `L3_EXCLUDED`）、`tier`（`T1` / `T3`）、`has_ja` 与 `timeline_block`，并记录已剔除的重复/排除项。
  - `entities_seed.json`：角色出场/台词统计与别名规范种子词表。
  - `scripts/`：12 份 T1 中日双语逐行对齐的游戏本体及特典剧本 JSONL（`01_ic.jsonl` ～ `12_mas_setsuna.jsonl`），含行级 `intimate_line_ranges` 敏感区间标注。
  - `novels_drama/`：10 篇 T1 双语官方数字小说（`dn_01` ～ `dn_10`）与 6 篇 T3 广播剧 / PTCD（`cd_01` ～ `cd_06`）。
  - `out_of_universe/`：5 篇 T3 现实世界主创访谈纯文本（`interview_01` ～ `interview_05`）。
- 根目录 `*.md`（`UNPACK_REPORT.md`、`VERIFY_REPORT.md`、`BLIND_AUDIT_REPORT.md` 等）：解包对齐、字库校验、隔离分层与盲测修复验收报告。

## 使用说明

- **直接查询知识库无需本目录**：下游 `wa2-kb/dist/wa2_kb.sqlite` 已将所需场景、摘要与向量全部打包入库，纯检索场景可直接使用 SQLite 文件。
- **重新执行上游切分流水线**：若需在 `wa2-kb` 中重跑 `scripts/chunk_scenes.py`，请将 `wa2-kb/config.yaml` 的 `raw_unpacked_dir` 指向本目录下的 `raw_unpacked/`。
- **注意**：如需全量重跑 `wa2-kb/scripts/build_sqlite.py`，该脚本还会读取 `raw_unpacked/songs/songs_index.yaml`（歌曲元数据索引）。
