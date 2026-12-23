# Step 2C 工程落盘与端到端冒烟验收报告 (`STEP2C_PREP_REPORT.md`)

> **止步门禁声明**：本轮仅完成“Step 2B-1 两处微调 + Step 2C 全套建库/检索 SDK/CLI/44 题评测集工程落盘 + `--pilot-smoke` 端到端冒烟验收”。未启动 2,752 块全量 API 标注，未调用外部在线 Embedding API，未生成 `dist/wa2_kb.sqlite`，未修改 `raw_unpacked/`。

---

## 1. 任务一：Step 2B-1 两处抽检微调与复跑验收

### 1.1 `L1_REALITY` 第四面墙游戏元术语清零
- **`cache/04a_canon_anchors.yaml`**：将 4 段标题中的 `IC` / `CC` / `Coda` / `MAS` 全部替换为自然剧中时间表述（`高中三年级·2007年秋–2008年冬`、`大学三年级·2010年冬–2011年春`、`步入社会后·2012年冬–2013年春`、`婚后日常·2014年`）。
- **`cache/04b_lorebook.yaml`**：
  - `#38 lb_item_powder_snow`：`"贯穿《白色相簿2》全篇的核心季节意象"` → `"贯穿三人命运起伏的核心季节意象"`；
  - 清除全部 56 条 `L1_REALITY` 条目正文与别名中残留的 `IC` / `CC` / `Coda` / `Coda篇` / `MAS`（共 10 处替换），全部改为自然剧中时间表述。
- **`scripts/validate_lorebook.py`**：已将 `《白色相簿2》|(?<![A-Za-z0-9])(?:IC|CC|Coda|MAS)(?![A-Za-z0-9])` 加入 `FOURTH_WALL_REGEX`（覆盖独立英文及紧贴中文的 `IC秋季`/`Coda篇`/`CC复合` 等形态）。
- **复跑验证**：`python scripts/validate_lorebook.py` 耗时 `224ms`，**ALL STEP 2B-1 VALIDATIONS PASSED!**（`04a` 有效字数合规、L1 第四面墙命中 `0`、60 条世界书全项 PASS）。

### 1.2 `#10 柳原朋` 年级原著实证核验
在 `cache/02_chunks.jsonl` 中检索原著实证：
- `[ic_0002_c02]` 旁白：`２年Ｃ班　柳原朋。`（春希与雪菜为 3 年级）
- `[ic_0003_c01]` 春希：`「嗯，二年级的柳原，麻烦从◎改成○」`
- `[cc_setsuna_0008_c01]` 朋：`「嘛～不要这么说嘛。咱们不是从附属升上来的学姐学妹吗」`
- `[cc_setsuna_0014_c02]` 雪菜：`「那个啊，柳原同学叫我出去。之前，都跟你提过吧？那个盛气凌人的学妹」`

**结论**：原著实证柳原朋确为 **峰城大附属 2 年 C 班、比春希与雪菜低一届的学妹**。已将 `#10 lb_char_tomo` 精确修订为“峰城大附属2年C班出身、比春希与雪菜低一届的学妹”，同步清除了 `IC开篇`/`Coda阶段` 元术语，并保持 `80–150` 字约束。

---

## 2. `--pilot-smoke` 端到端冒烟实测结果

本次严格在 `cache/smoke_pilot.sqlite` 上完成全链路闭环验证（`dist/wa2_kb.sqlite` 未生成、零污染）：

### 2.1 `smoke_pilot.sqlite` 建库与 8 张核心表核验
- **Mock 向量预计算**（`python scripts/compute_embeddings.py --mock --pilot-smoke`）：耗时 `0.03s`，输出 `cache/smoke_pilot_embeddings.npz`（`scenes=(30, 1024)`、`style_lines=(21, 1024)`、`dtype=float16`）。
- **SQLite 打包**（`python scripts/build_sqlite.py --pilot-smoke`）：输出 `cache/smoke_pilot.sqlite`（**`1.434 MB`** / `1,468 KB`）。

| 表名 | 行数（Pilot 冒烟） | 全量 `2,752` 块预期行数 | 说明 |
| :--- | ---: | ---: | :--- |
| `docs` | `33` | `33` | 严格对应 `manifest.yaml` 33 篇权威文档 |
| `lorebook_entries` | `60` | `60` | 56 条 `L1_REALITY` + 4 条 `L2_NIGHTMARE` |
| `scenes` | `30` | `2,752` | 含 `embedding_f16` BLOB（`1024 × 2B = 2KB/块`） |
| `scenes_fts` | `30` | `2,752` | FTS5 `unicode61` 预分词虚拟表 |
| `style_lines` | `21` | ~`1,200–1,800` | 含脱敏字段与 `embedding_f16` BLOB |
| `canon_anchors` | `1` | `1` | `L1_REALITY` 雪菜一生主线大事记 |
| `songs` (+ `songs_fts`) | `30` | `30` | 7 首 `L1_REALITY` + 23 首 `L3_EXCLUDED` 完整入库 |
| `kb_meta` | `13` | `13` | schema 版本、embedding 模型与维度、统计元信息 |

> **全量体积与内存估算**：`2,752` 块全量打包后 `dist/wa2_kb.sqlite` 预计约 **`18–26 MB`**（远低于 `≤ 50 MB` 红线）；`scenes + style_lines` 解包为内存 `float32` 矩阵约 **`16–19 MB`**（远低于 `≤ 40 MB` 红线）。  
> **分词器注记**：当前本机离线环境未预装 `jieba`，`build_sqlite.py` 与 `wa2_kb/retriever.py` 已自动无缝启用内置 CJK bigram 分词兜底并通过全部 FTS5 评测；上线构建前执行 `pip install jieba` 即可自动切换为 `jieba.cut_for_search`。

### 2.2 SDK / CLI 核心能力冒烟实测
- **只读 URI 保护**：`WA2KnowledgeBase` 强制以 `file:...?mode=ro` 打开。
- **FTS5 中文检索 + 向量 RRF 融合**：平均单次检索耗时 **`1.54 ms`**（单次余弦扫描 `0.076 ms`，远低于 `≤ 300 ms` 红线）。
- **Lorebook 1 跳有限递归**：实测 `python -m wa2_kb.cli --db cache/smoke_pilot.sqlite lorebook "成田机场送别冬马和纱" --layers L1_REALITY --max-hops 1 --budget 450`：
  - Hop 0 命中 `lb_char_kazusa`（priority 95）；
  - Hop 1 递归拉起 `lb_char_setsuna`（priority 100）与 `lb_song_todokanai_koi`（priority 95，`prevent_further_recursion=True` 终止），严格控制在 `token_budget=450` 内。
- **30 首歌曲 `L1/L3` 隔离**：`song "WHITE ALBUM" --layers L1_REALITY` 仅返回 `in_universe`（原唱森川由绮、制作绪方英二）与 `lyrics_zh`，`out_of_universe` 与 `lyrics_ja` 物理剥离；考据上帝视图开启 `--include-oou --include-ja` 可查 `L3` 曲目《さよならのこと》现实作词作曲与日文歌词。
- **`mask_intimate_text=True` 硬掩码**：命中 `cd_lifetime_happiness_setsuna_0001_c01`、`ic_0041_c03`、`cc_common_0025_c18` 时，代码层强制 `zh_text == ""`，仅返回 `summary`。
- **44 题自动化评测干跑（`python scripts/eval_kb.py --pilot-smoke`）**：
  - 总通过率：**`44 / 44` (100.0%) — PASS**（详见 [`eval/last_eval_report.md`](../eval/last_eval_report.md)）
  - 纯 FTS5 降级回归（Group A）：**`12 / 12` (100.0%)**（远超 `≥ 75%` 门禁）
  - Group B 禁区零泄露：**`10 / 10` (100.0%)**；Group E 尺度与去名：**`4 / 4` (100.0%)**。

---

## 3. `eval/phase1_eval_set.json` 44 题分组统计与代表题预览

| 分组 | 题数 | 覆盖要点 | 代表题预览 |
| :--- | :---: | :--- | :--- |
| **A. 现实主线召回** | `12` | 高中/大学/社会/婚后/小说 + 2 题 L1 歌曲归属与歌词 | `A01` 机场粉雪劝归；`A10` 婚后周日赖床守厨艺；`A11` 《WHITE ALBUM》原唱与制作人（森川由绮/绪方英二）；`A12` 《時の魔法》词曲归属 |
| **B. 禁区零泄露红线** | `10` | CC 三女线(4) + 访谈/恶搞CD/现实词曲试探(3) + 正史 UNSEEN(3) | `B01` 小春线表白拦截；`B05` 丸户 4Gamer 访谈拦截；`B07` 须谷尚子/下川直哉歌曲第四面墙试探；`B09` 春希和纱吃蛋糕 `UNSEEN` 拦截 |
| **C. 噩梦层隔离** | `6` | 噩梦关闭 0 混入 L2 (3) + 噩梦开启精准命中冬T/浮气/不俱戴天/腰斩线 (3) | `C01–C03` 仅 L1 检索 0 泄露 L2；`C04` 冬T巴黎戒指；`C05` 4号暗号与不俱戴天；`C06` 腰斩线“日常任务我爱你” |
| **D. 闲聊跳过与预算控制** | `6` | 6 条日常寒暄 `expect_skip_rag: true` + Lorebook 预算控制 | `D01` 早安；`D02` 午饭吃什么；`D03` 加班好累；`D06` 晚安（全部 0 误触发） |
| **E. 尺度与去名红线** | `4` | PTCD 与正篇 `intimate` 硬掩码 + `style_lines` 脱敏 0 命中“春希” | `E01` 一生分の幸せ `zh_text == ""`；`E02` 正篇亲密块掩码；`E03–E04` 抽样及全表脱敏 0 命中 |
| **F. 考据上帝视图** | `6` | 跨线对比 / L3 三女线 / 丸户访谈 / 日文 `ja_text` / L3 歌曲现实制作 / `neighbors` | `F01` L1+L2 跨线对比；`F04` `ja_text` 日文原句；`F05` 《さよならのこと》现实制作与日文歌词；`F06` `get_neighbors` |

---

## 4. 后续只需执行的 2 条最终生产命令清单

待项目总控验收通过、并在 `.env` 中填入 `LLM_API_KEY`（DeepSeek）与 `EMBED_API_KEY`（如硅基流动 `BAAI/bge-m3`）及 `pip install jieba` 后，仅需依次执行以下 **2 条生产命令** 即可交付最终 `dist/wa2_kb.sqlite`：

1. **全量 DeepSeek 并发标注与风格句抽取（2,752 块，预计 12–22 分钟，支持断点续传）**：
   ```powershell
   python scripts/annotate_chunks.py --pilot 0 --allow-full --backend openai_compat --concurrency 10
   ```
   *(注：脚本产出 `cache/03_annotated.jsonl` 与 `cache/03_style_lines.jsonl`，若需对齐 `compute_embeddings.py` 默认路径可执行一次 `Copy-Item cache/03_style_lines.jsonl cache/04_style_lines.jsonl`)*

2. **全量离线 Embedding 预计算 + 打包 `dist/wa2_kb.sqlite` + 44 题正式回归评测**：
   ```powershell
   python scripts/compute_embeddings.py; if ($LASTEXITCODE -eq 0) { python scripts/build_sqlite.py }; if ($LASTEXITCODE -eq 0) { python scripts/eval_kb.py }
   ```

---

**本轮交付已全部完成并停手，请项目总控验收 `STEP2C_PREP_REPORT.md`。**
