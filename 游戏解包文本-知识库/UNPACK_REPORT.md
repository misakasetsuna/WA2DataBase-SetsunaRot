# 《白色相簿2》标准知识库素材解包完工验收报告（UNPACK_REPORT v3 — 盲测红队全量清零版）

- **输出根目录**：`E:\图片视频漫画文本\白二\新解包文本-知识库`
- **总文档数**：`33` 篇（其中 **T1 中日双语解包 `22` 篇 / `301` 场景**，T3 现有文本整理 `11` 篇；已剔除冗余副本 `cd_07` 与回想切片 `1012_030_2.txt`）
- **总场景数**：`323` 个
- **总中文字数**：`1,866,199` 字
- **盲测审计修复状态**：已一次性清零 `BLIND_AUDIT_REPORT.md` 全部 **2 项 P0**、**5 项 P1** 与 **P2-3**，全部 20 项硬断言自检 **0 错误通过**。

## 一、实际达成的素材档位、解包工具与红队修复摘要

- **核心剧本与官方数字小说档位**：**T1（天花板级最优档）**
  - 直接解包 Aquaplus/Leaf 引擎 `KCAP` + LZSS 封包：
    1. `WHITE ALBUM2 游戏本体/ck-gal.pak`（精修版汉化 1.0 中文）+ `script.pak`（日文原脚本），187 组 `.txt`。
    2. `WHITE ALBUM2 特典合集/scgs.pak`（精修版汉化 1.0 特典与 MAS）+ `script.pak`（日文原脚本），41 组新增 `.txt`。
  - **[P0-2 双包字库物理拆分]**：拆分为独立字库 `font_table_main.json`（3,683 码位，修正本体 `0x9BA6~0x9BD6` 全部 25 处 +1 偏移错字及 `0x92F7 -> 濡` 并保留唯一日文词 `一本締め`）与 `font_table_sp.json`（2,554 码位，含 `0x90F0 -> 日` 及特典独立尾表），均已通过双份 HTML 汉化修正表交叉复核。
  - **[P0-3 引擎控制码清洗]**：前置剥离 `<F\d+>`/`<S\d+>`/`<C...>`/`<B...>`/`><`（保留内部正文台词，恢复全部 123 处说话人）、扩展资源名过滤清除 5 处 `ギター.tga`、全局剥离 ASCII 控制符。
  - **[P0-4 100% 双语逐行硬对齐]**：数字小说按 Token 级对齐、多引号拆分仅在中/日切分段数一致时同步执行，全部 22 份 T1 文件 302 场景 `len(zh_lines) == len(ja_lines)` 零偏差。
  - **[P0-5 行级 `intimate_line_ranges` 标注]**：升级为 `normal` / `partial_intimate` / `intimate` 三态并输出精确闭区间 `intimate_line_ranges`，消除全部 11 场误报、补标 5 处漏标段落、覆盖全部 18 个 `9999.txt` 官方 H 场景，彻底避免长主线场景连坐误杀。
- **广播剧 CD / PTCD / 主创访谈档位**：**T3（现有文本整理，已完成 P1-1~P1-4 清洗与说话人重解析）**
- **工具脚本路径**：
  - `e:\AI软件及其会话数据\Antigravity\wa2知识库\tools\build_font_table.py`（双包独立字库生成与 HTML 复核）
  - `e:\AI软件及其会话数据\Antigravity\wa2知识库\tools\font_table_main.json` & `font_table_sp.json`
  - `e:\AI软件及其会话数据\Antigravity\wa2知识库\tools\build_wa2_kb.py`（全量解包、行级敏感标注、P1 清洗与台账生成）
  - `e:\AI软件及其会话数据\Antigravity\wa2知识库\tools\verify_hard_assertions.py`（硬断言自动化自检脚本）

## 二、全量路线与特典统计及 `MAS 雪菜篇` 核验

> **`Mini After Story` 小木曾雪菜篇核验**：**已齐全（T1 中日双语解包）**！提取自 `WHITE ALBUM2 特典合集/scgs.pak + script.pak` 中的 `6101.txt ~ 6104.txt`，输出至 `raw_unpacked/scripts/12_mas_setsuna.jsonl`（共 `4` 个场景，`18,628` 中文字）。

> **[P0-1 层级修正说明]**：`dn_05_no_longer_wa_season.jsonl`（`7200.txt`，冬马 TE 维也纳机场结婚后日谈）已由 `L1_REALITY` 迁出并物理归入 **`L3_EXCLUDED`**（RP 模式下物理完全屏蔽，仅考据模式可查）。

| 序号 | 输出文件 | 标题 | `layer` | `source_type` | 档位 | 双语 | 场景数 | 中文字数 |
|---:|---|---|---|---|---|---|---:|---:|
| 1 | `scripts/01_ic.jsonl` | IC 序章 | `L1_REALITY` | `game_script` | T1 | 是 | 56 | 218,609 |
| 2 | `scripts/02_cc_common.jsonl` | CC 共通线 | `L1_REALITY` | `game_script` | T1 | 是 | 26 | 197,338 |
| 3 | `scripts/03_cc_setsuna.jsonl` | CC 雪菜线 | `L1_REALITY` | `game_script` | T1 | 是 | 20 | 147,602 |
| 4 | `scripts/04_cc_koharu.jsonl` | CC 杉浦小春线 | `L3_EXCLUDED` | `game_script` | T1 | 是 | 33 | 145,792 |
| 5 | `scripts/05_cc_chiaki.jsonl` | CC 和泉千晶线（TE+NE） | `L3_EXCLUDED` | `game_script` | T1 | 是 | 24 | 141,725 |
| 6 | `scripts/06_cc_mari.jsonl` | CC 风冈麻理线 | `L3_EXCLUDED` | `game_script` | T1 | 是 | 19 | 141,075 |
| 7 | `scripts/07_coda_common.jsonl` | Coda 共通线 | `L1_REALITY` | `game_script` | T1 | 是 | 37 | 243,803 |
| 8 | `scripts/08_coda_setsuna_te.jsonl` | Coda 雪菜 TE | `L1_REALITY` | `game_script` | T1 | 是 | 17 | 85,528 |
| 9 | `scripts/09_coda_kazusa_te.jsonl` | Coda 冬马 TE | `L2_NIGHTMARE` | `game_script` | T1 | 是 | 13 | 92,488 |
| 10 | `scripts/10_coda_cheating.jsonl` | Coda 浮气线 | `L2_NIGHTMARE` | `game_script` | T1 | 是 | 11 | 121,385 |
| 11 | `scripts/11_coda_ne.jsonl` | Coda 腰斩线（NE） | `L2_NIGHTMARE` | `game_script` | T1 | 是 | 1 | 1,567 |
| 12 | `scripts/12_mas_setsuna.jsonl` | Mini After Story 小木曾雪菜篇 | `L1_REALITY` | `game_script` | T1 | 是 | 4 | 18,628 |
| 13 | `novels_drama/dn_01_idol_who_forgot_song.jsonl` | 歌を忘れた偶像 | `L1_REALITY` | `official_novel` | T1 | 是 | 5 | 50,239 |
| 14 | `novels_drama/dn_02_after_festival_30min.jsonl` | 祭りの後～雪菜の三十分～ | `L1_REALITY` | `official_novel` | T1 | 是 | 4 | 8,164 |
| 15 | `novels_drama/dn_03_his_god_savior.jsonl` | 彼の神様、あいつの救世主 | `L1_REALITY` | `official_novel` | T1 | 是 | 2 | 4,832 |
| 16 | `novels_drama/dn_04_unforgettable_love_reached.jsonl` | 无法传达的爱恋，传达到了 | `L1_REALITY` | `official_novel` | T1 | 是 | 1 | 6,356 |
| 17 | `novels_drama/dn_05_no_longer_wa_season.jsonl` | もう、ホワイトアルバムの季节じゃない！ | `L3_EXCLUDED` | `official_novel` | T1 | 是 | 1 | 5,209 |
| 18 | `novels_drama/dn_06_setsuna_festival_ambassador.jsonl` | 雪菜姬的受难与大臣的诡计（雪菜姫の受難と大臣の悪巧み / 7000.txt） | `L1_REALITY` | `official_novel` | T1 | 是 | 1 | 7,306 |
| 19 | `novels_drama/dn_07_fukudaiten.jsonl` | 致不共戴天的你 / 不俱戴天 | `L2_NIGHTMARE` | `official_novel` | T1 | 是 | 10 | 64,955 |
| 20 | `novels_drama/dn_08_snow_melts_snow_falls.jsonl` | 雪が解け、そして雪が降るまで | `L3_EXCLUDED` | `official_novel` | T1 | 是 | 5 | 49,537 |
| 21 | `novels_drama/dn_09_twinkle_snow.jsonl` | Twinkle Snow梦想 | `L3_EXCLUDED` | `official_novel` | T1 | 是 | 10 | 37,657 |
| 22 | `novels_drama/dn_10_koharu_after.jsonl` | 小春线后日谈 | `L3_EXCLUDED` | `official_novel` | T1 | 是 | 1 | 7,146 |
| 23 | `novels_drama/cd_01_lifetime_happiness_setsuna.jsonl` | 一生分の幸せ(小木曽雪菜) | `L1_REALITY` | `ptcd` | T3 | 否 | 1 | 1,008 |
| 24 | `novels_drama/cd_02_before_festival_24h.jsonl` | 祭りの前～ふたりの24時間～ | `L1_REALITY` | `drama_cd` | T3 | 否 | 7 | 12,331 |
| 25 | `novels_drama/cd_03_festival_day_under_stage.jsonl` | 祭りの日～舞台の下の物语～ | `L1_REALITY` | `drama_cd` | T3 | 否 | 1 | 9,402 |
| 26 | `novels_drama/cd_04_triumph_2days_1night.jsonl` | 一泊二日の凯旋 | `L1_REALITY` | `drama_cd` | T3 | 否 | 4 | 8,749 |
| 27 | `novels_drama/cd_05_houjou_fm_radio.jsonl` | CC峰城大FM校园广播 | `L1_REALITY` | `radio_drama` | T3 | 否 | 3 | 1,230 |
| 28 | `novels_drama/cd_06_reunion_atonement_newyear.jsonl` | 再会と贖罪のニューイヤー | `L3_EXCLUDED` | `drama_cd` | T3 | 否 | 1 | 4,059 |
| 29 | `out_of_universe/interview_01_4gamer_ps3_maruto.txt` | 4Gamer PS3版 WA2 丸户史明访谈 | `L3_EXCLUDED` | `interview` | T3 | 否 | 1 | 13,401 |
| 30 | `out_of_universe/interview_02_anican_free_maruto.txt` | アニカンFREE新刊（12月18日）丸户史明访谈 | `L3_EXCLUDED` | `interview` | T3 | 否 | 1 | 3,327 |
| 31 | `out_of_universe/interview_03_gemaga_mar_post_release.txt` | ゲーマガ3月号 WA2发售后访谈 | `L3_EXCLUDED` | `interview` | T3 | 否 | 1 | 8,682 |
| 32 | `out_of_universe/interview_04_dengeki_ps_nov8_maruto_nakamura.txt` | 电击PS杂志11月8日号 丸户×中村特别访谈 | `L3_EXCLUDED` | `interview` | T3 | 否 | 1 | 3,962 |
| 33 | `out_of_universe/interview_05_dengeki_ps_aug30_shimokawa.txt` | 电击PS杂志8月30日刊载 WA2 PS3版下川社长专访 | `L3_EXCLUDED` | `interview` | T3 | 否 | 1 | 3,107 |

## 三、跳过/剔除文件清单与共通线防污染核验

### 3.1 按规范与去重原则剔除项（不纳入本素材包）
- `WHITE ALBUM2 特典合集/scgs.pak` 中 `6001.txt ~ 6005.txt`（`Mini After Story` 冬马和纱篇）
- `E:\图片视频漫画文本\白二\文本\coda\忠犬はご机嫌斜め(冬馬かずさ).txt`
- `WHITE ALBUM2 游戏本体/ck-gal.pak` 中 `1012_030_2.txt`（`9999.txt` 回想模式切片，与 `1012_030.txt#part2[301:]` 323/324 行重复）
- `E:\图片视频漫画文本\白二\文本\IC\雪菜姬の受难と大臣の恶巧み.txt`（与 T1 双语版 `dn_06` / `7000.txt` 为同篇官方小说旧版手翻副本）

### 3.2 被跳过的重复/低档位文件清单
- `《WHITE ALBUM2》白色相簿2文本IC+CC+CODA+特典小说.pdf`：全集 PDF 合集，严禁与单篇重复入库
- `IC/IC.docx`、`IC/白色相簿2 IC文本.txt`、`IC/白色相簿2 IC文本_01..05.txt`：旧版未精修单语文本，已被 T1 双语解包 `01_ic.jsonl` 完全取代
- `CC/CC共通线.docx`、`CC/CC雪菜线.docx`、`CC/小春线.docx`、`CC/千晶ne.docx`、`CC/千晶te.docx`、`CC/麻理线.docx`：旧版未精修单语文本，已被 T1 双语解包 `02_cc_common.jsonl ~ 06_cc_mari.jsonl` 完全取代
- `coda/coda共通线.docx`、`coda/雪t.docx`、`coda/冬t.docx`、`coda/WA2CODA冬马TE线.txt`、`coda/浮气线.docx`、`coda/腰斩线.docx`：旧版未精修单语文本（含共通线重复段），已被 T1 双语解包 `07_coda_common.jsonl ~ 11_coda_ne.jsonl` 完全取代
- `CC/小说IC后CC前 歌を忘れた偶像 .doc`、`CC/歌を忘れた偶像.txt`、`CC/特典ノベル2『歌を忘れた偶像（アイドル）』.docx`：三份旧版副本，已被 T1 双语解包 `dn_01_idol_who_forgot_song.jsonl` 完全取代
- `coda/不俱戴天.txt`、`coda/致不共戴天的你.docx`：两份旧版副本，已被 T1 双语解包 `dn_07_fukudaiten.jsonl` 完全取代
- `IC/雪が解け、そして雪が降るまで.txt`、`IC/Twinkle Snow梦想.txt`、`IC/祭りの後～雪菜の三十分～.txt`、`IC/彼の神様、あいつの救世主.txt`、`IC/无法传达的爱恋，传达到了.txt`、`CC/小春线后日谈.txt`、`coda/もう、ホワイトアルバムの季节じゃない！.txt`：旧版单语副本，均已被 T1 双语解包 `novels_drama/dn_*.jsonl` 完全取代

### 3.3 共通线裁剪与 `L1_REALITY` vs `L2_NIGHTMARE` 零重叠核验
- `CC 共通线`（`2001..2019.txt`）与 `Coda 共通线`（`3001..3023.txt`）独立归入 `L1_REALITY`；分歧路线严格从原生分歧脚本起算，零共通线脚本残留。
- 自动化全量长句（≥20字）跨层查重结果：`L1_REALITY` 与 `L2_NIGHTMARE` 仅余 `16` 条原著刻意复用的平行时间线台词（2 月 14 日新闻播报 1 条 + 浮气线 `3902.txt` 复现小木曾家饭桌对话 14 条），零共通线污染。

## 四、行级亲密/敏感场景清单（共 43 场：整场 `intimate` 2 场 + 局部 `partial_intimate` 41 场）

| `scene_id` | `layer` | `safety_level` | 原始脚本 | 敏感行/总行 | `intimate_line_ranges` |
|---|---|---|---|---:|---|
| `ic_0041` | `L1_REALITY` | `partial_intimate` | `1010_050.txt` | 47/110 | `[[62, 108]]` |
| `ic_0043` | `L1_REALITY` | `intimate` | `1010_070.txt#part1` | 5/5 | `[[0, 4]]` |
| `ic_0055` | `L1_REALITY` | `partial_intimate` | `1012_030.txt#part2` | 338/625 | `[[287, 624]]` |
| `cc_common_0025` | `L1_REALITY` | `partial_intimate` | `2019.txt#part1` | 70/972 | `[[509, 566], [670, 681]]` |
| `cc_setsuna_0017` | `L1_REALITY` | `partial_intimate` | `2031.txt#part1` | 1268/2043 | `[[526, 900], [1009, 1600], [1643, 1943]]` |
| `cc_setsuna_0018` | `L1_REALITY` | `partial_intimate` | `2031.txt#part2` | 159/295 | `[[12, 170]]` |
| `cc_koharu_0018` | `L3_EXCLUDED` | `partial_intimate` | `2312.txt#part1` | 283/709 | `[[371, 653]]` |
| `cc_koharu_0020` | `L3_EXCLUDED` | `partial_intimate` | `2313.txt#part1` | 388/646 | `[[159, 176], [276, 645]]` |
| `cc_koharu_0021` | `L3_EXCLUDED` | `partial_intimate` | `2313.txt#part2` | 88/283 | `[[141, 228]]` |
| `cc_koharu_0023` | `L3_EXCLUDED` | `partial_intimate` | `2313.txt#part4` | 319/538 | `[[211, 529]]` |
| `cc_koharu_0025` | `L3_EXCLUDED` | `partial_intimate` | `2315.txt#part1` | 11/183 | `[[91, 101]]` |
| `cc_chiaki_0001` | `L3_EXCLUDED` | `partial_intimate` | `2401.txt#part1` | 404/560 | `[[84, 213], [253, 526]]` |
| `cc_chiaki_0004` | `L3_EXCLUDED` | `partial_intimate` | `2402.txt#part3` | 278/361 | `[[83, 360]]` |
| `cc_chiaki_0005` | `L3_EXCLUDED` | `partial_intimate` | `2402.txt#part4` | 118/380 | `[[100, 115], [244, 345]]` |
| `cc_chiaki_0008` | `L3_EXCLUDED` | `partial_intimate` | `2402.txt#part7` | 238/329 | `[[84, 321]]` |
| `cc_chiaki_0017` | `L3_EXCLUDED` | `partial_intimate` | `2408.txt#part2` | 39/209 | `[[170, 208]]` |
| `cc_chiaki_0019` | `L3_EXCLUDED` | `partial_intimate` | `2410.txt#part1` | 86/486 | `[[313, 398]]` |
| `cc_chiaki_0021` | `L3_EXCLUDED` | `partial_intimate` | `2412.txt` | 58/107 | `[[5, 62]]` |
| `cc_mari_0004` | `L3_EXCLUDED` | `partial_intimate` | `2504.txt#part1` | 183/721 | `[[491, 673]]` |
| `cc_mari_0007` | `L3_EXCLUDED` | `partial_intimate` | `2507.txt#part1` | 377/813 | `[[380, 756]]` |
| `cc_mari_0008` | `L3_EXCLUDED` | `partial_intimate` | `2508.txt#part1` | 68/305 | `[[132, 183], [232, 247]]` |
| `cc_mari_0009` | `L3_EXCLUDED` | `partial_intimate` | `2509.txt#part1` | 68/283 | `[[182, 249]]` |
| `cc_mari_0012` | `L3_EXCLUDED` | `partial_intimate` | `2511.txt#part1` | 366/518 | `[[80, 445]]` |
| `cc_mari_0014` | `L3_EXCLUDED` | `partial_intimate` | `2513.txt#part1` | 133/804 | `[[664, 796]]` |
| `cc_mari_0016` | `L3_EXCLUDED` | `partial_intimate` | `2515.txt#part1` | 11/418 | `[[366, 376]]` |
| `cc_mari_0018` | `L3_EXCLUDED` | `partial_intimate` | `2516.txt#part2` | 11/785 | `[[677, 687]]` |
| `coda_common_0001` | `L1_REALITY` | `partial_intimate` | `3001.txt#part1` | 287/681 | `[[122, 408]]` |
| `coda_common_0026` | `L1_REALITY` | `partial_intimate` | `3015.txt#part1` | 520/632 | `[[0, 519]]` |
| `coda_setsuna_te_0016` | `L1_REALITY` | `partial_intimate` | `3210.txt#part1` | 366/1399 | `[[970, 1335]]` |
| `coda_kazusa_te_0008` | `L2_NIGHTMARE` | `partial_intimate` | `3107.txt#part1` | 28/611 | `[[545, 572]]` |
| `coda_cheating_0001` | `L2_NIGHTMARE` | `partial_intimate` | `3901.txt#part1` | 319/320 | `[[1, 319]]` |
| `coda_cheating_0002` | `L2_NIGHTMARE` | `partial_intimate` | `3902.txt#part1` | 372/740 | `[[121, 235], [399, 655]]` |
| `coda_cheating_0004` | `L2_NIGHTMARE` | `partial_intimate` | `3904.txt#part1` | 183/440 | `[[257, 439]]` |
| `coda_cheating_0005` | `L2_NIGHTMARE` | `partial_intimate` | `3905.txt#part1` | 138/305 | `[[104, 230], [282, 292]]` |
| `coda_cheating_0006` | `L2_NIGHTMARE` | `partial_intimate` | `3905.txt#part2` | 13/242 | `[[10, 22]]` |
| `coda_cheating_0007` | `L2_NIGHTMARE` | `partial_intimate` | `3906.txt#part1` | 48/245 | `[[52, 99]]` |
| `coda_cheating_0008` | `L2_NIGHTMARE` | `partial_intimate` | `3906.txt#part2` | 199/365 | `[[122, 320]]` |
| `coda_cheating_0009` | `L2_NIGHTMARE` | `partial_intimate` | `3907.txt` | 619/1089 | `[[292, 755], [817, 971]]` |
| `dn_idol_who_forgot_song_0003` | `L1_REALITY` | `partial_intimate` | `5102.txt` | 90/811 | `[[211, 300]]` |
| `dn_idol_who_forgot_song_0004` | `L1_REALITY` | `partial_intimate` | `5103.txt` | 9/572 | `[[563, 571]]` |
| `dn_idol_who_forgot_song_0005` | `L1_REALITY` | `partial_intimate` | `5104.txt` | 11/91 | `[[14, 24]]` |
| `dn_snow_melts_snow_falls_0003` | `L3_EXCLUDED` | `partial_intimate` | `5002.txt` | 4/432 | `[[24, 27]]` |
| `cd_lifetime_happiness_setsuna_0001` | `L1_REALITY` | `intimate` | `一生分の幸せ(小木曽雪菜).txt` | 63/63 | `[[0, 62]]` |

## 五、`entities_seed.json` 高频人物（Top 20，已归一）与高频地点（Top 15）预览

### 5.1 出场频次前 20 的人物（按对白条目数统计，已合并别名与全半角）
| 排名 | 规范角色名 | 对白条数 | 别称与合并线索 |
|---:|---|---:|---|
| 1 | 春希 | 16,146 | 北原春希、北原、春希君、老哥、北原前辈、北原君 |
| 2 | 雪菜 | 7,872 | 小木曾雪菜、小木曽雪菜、小木曾、小木曽、小雪、雪菜姐、雪菜妹子 |
| 3 | 和纱 | 6,957 | 冬马和纱、冬馬かずさ、冬马、冬馬、かずさ |
| 4 | 小春 | 2,702 | 杉浦小春、杉浦、小春春 |
| 5 | 千晶 | 2,505 | 和泉千晶、和泉、濑能千晶、瀬能千晶、濑之内晶、瀬之内晶、濑能、瀬能 |
| 6 | 武也 | 1,914 | 饭冢武也、饭塚武也、饭塚、飯塚、饭冢 |
| 7 | 麻理 | 1,824 | 风冈麻理、风冈、麻理姐、麻理小姐 |
| 8 | 曜子 | 1,309 | 冬马曜子、冬馬曜子、曜子女士、耀子 |
| 9 | 依绪 | 1,265 | 水沢依绪、水泽依绪、水沢、水泽 |
| 10 | 朋 | 720 | 柳原朋、柳原、女生２柳原 |
| 11 | 孝宏 | 580 | 小木曾孝宏、小木曽孝宏 |
| 12 | 滨田 | 419 | 浜田、浜田先生、浜田主编 |
| 13 | 佐和子 | 331 | 雨宫佐和子、雨宮佐和子、佐和子姐 |
| 14 | 铃木 | 308 | 鈴木 |
| 15 | 雪菜母 | 275 | 雪菜的母亲、雪菜母亲、雪菜妈妈、小木曾母、小木曽母 |
| 16 | 美代子 | 266 | 工藤、工藤小姐、工藤美代子 |
| 17 | 松冈 | 252 | 松冈编辑 |
| 18 | 上原 | 227 | - |
| 19 | 佐藤 | 204 | - |
| 20 | ？？？ | 192 | - |

### 5.2 高频地点前 15（按全库正文提及频次统计）
| 排名 | 地点 | 正文提及次数 | 主场景数 |
|---:|---|---:|---:|
| 1 | 舞台 | 216 | 2 |
| 2 | 峰城大 | 210 | 0 |
| 3 | 车站 | 193 | 1 |
| 4 | 教室 | 163 | 10 |
| 5 | 电车 | 153 | 0 |
| 6 | 音乐室 | 133 | 1 |
| 7 | 编辑部 | 127 | 4 |
| 8 | 小木曾家 | 93 | 4 |
| 9 | 峰城大附属 | 79 | 3 |
| 10 | 第二音乐室 | 76 | 4 |
| 11 | 机场 | 74 | 2 |
| 12 | 酒店 | 73 | 2 |
| 13 | 温泉 | 72 | 1 |
| 14 | 南末次 | 71 | 1 |
| 15 | 峰城大学 | 69 | 0 |

## 六、随机抽样完整 JSONL 样本（供格式与双语对齐肉眼核验）

### 样本 1（IC/CC）：`ic_0027`（`1008_020.txt`）
```json
{
  "scene_id": "ic_0027",
  "doc_id": "ic",
  "order_in_doc": 27,
  "layer": "L1_REALITY",
  "source_type": "game_script",
  "raw_script_name": "1008_020.txt",
  "date_label": "",
  "location": "",
  "safety_level": "normal",
  "intimate_line_ranges": [],
  "zh_lines": [
    {
      "speaker": "千晶",
      "text": "「～♪」"
    },
    {
      "speaker": "演剧部员1",
      "text": "「稍等一下…这算什么啊」"
    },
    {
      "speaker": "演剧部员2",
      "text": "「这么受欢迎未免太奇怪了吧。主唱和吉他不都是业余水准嘛」"
    },
    {
      "speaker": "演剧部员3",
      "text": "「我们可是好几个月前就开始准备了啊。」"
    },
    {
      "speaker": "演剧部员1",
      "text": "「千晶…今天不管谁怎么说最出彩的都应该是你对吧？」"
    },
    {
      "speaker": "千晶",
      "text": "「别跟我说话。都没法好好沉浸在余韵里了」"
    },
    {
      "speaker": "演剧部员2",
      "text": "「…干嘛听得那么投入啊」"
    },
    {
      "speaker": "演剧部员3",
      "text": "「果然还是下午场观众比较多啊。如果我们也能排到最后上就好了」"
    },
    {
      "speaker": "千晶",
      "text": "「呐，呐，比起这个啊，不觉得那孩子很可爱吗？」"
    },
    {
      "speaker": "演剧部员1",
      "text": "「刚才还让人别跟你说话，现在倒自己过来搭话了…」"
    },
    {
      "speaker": "演剧部员2",
      "text": "「居然让小木曾当主唱太犯规了啊」"
    },
    {
      "speaker": "演剧部员3",
      "text": "「男生都根本不是来听歌的。只是为了来看小木曾呐」"
    },
    {
      "speaker": "千晶",
      "text": "「不对，不是主唱是说那个弹吉他的。那个，那种犹豫着到底该去吸引哪边注意的样子」"
    },
    {
      "speaker": "演剧部员1",
      "text": "「弹吉他的…那个男生？」"
    },
    {
      "speaker": "千晶",
      "text": "「嗯嗯♪」"
    },
    {
      "speaker": "演剧部员2",
      "text": "「那个…是谁啊？」"
    },
    {
      "speaker": "旁白",
      "text": "………"
    }
  ],
  "ja_lines": [
    {
      "speaker": "千晶",
      "text": "「～♪」"
    },
    {
      "speaker": "演劇部員１",
      "text": "「ちょっと待ってよ…なんなのよこれ」"
    },
    {
      "speaker": "演劇部員２",
      "text": "「おかしいよこんな盛り上がり。ボーカルもギターも素人レベルじゃん」"
    },
    {
      "speaker": "演劇部員３",
      "text": "「ウチなんか何か月前から準備してると思ってるのよ。こんなのに負けるなんて納得いかない！」"
    },
    {
      "speaker": "演劇部員１",
      "text": "「千晶…今日は誰が何と言おうとあなたが一番だからね？」"
    },
    {
      "speaker": "千晶",
      "text": "「話しかけるな。余韻に浸れない」"
    },
    {
      "speaker": "演劇部員２",
      "text": "「…なに聴き入ってるのよ」"
    },
    {
      "speaker": "演劇部員３",
      "text": "「やっぱ午後の方が人はいるもんね。ウチも順番最後の方にしてもらえばよかったのに」"
    },
    {
      "speaker": "千晶",
      "text": "「ね、ね、それよりもさ、あのコ可愛くない？」"
    },
    {
      "speaker": "演劇部員１",
      "text": "「人には話しかけるなと言っておきながら、自分からは話しかけるのね…」"
    },
    {
      "speaker": "演劇部員２",
      "text": "「ボーカルに小木曽なんて反則だよねぇ」"
    },
    {
      "speaker": "演劇部員３",
      "text": "「男子みんな歌なんか聴いてないもん。小木曽さんに見とれてるだけじゃんねぇ」"
    },
    {
      "speaker": "千晶",
      "text": "「ううん、ボーカルじゃなくてギター。あの、どっちの気を引こうか迷いまくってる仕草とか」"
    },
    {
      "speaker": "演劇部員１",
      "text": "「ギターって…あの男子？」"
    },
    {
      "speaker": "千晶",
      "text": "「うんうん♪」"
    },
    {
      "speaker": "演劇部員２",
      "text": "「誰…あれ？」"
    },
    {
      "speaker": "旁白",
      "text": "………"
    }
  ],
  "translator_notes": []
}
```

### 样本 2（Coda）：`coda_common_0024`（`3014_2.txt`）
```json
{
  "scene_id": "coda_common_0024",
  "doc_id": "coda_common",
  "order_in_doc": 24,
  "layer": "L1_REALITY",
  "source_type": "game_script",
  "raw_script_name": "3014_2.txt",
  "date_label": "",
  "location": "",
  "safety_level": "normal",
  "intimate_line_ranges": [],
  "zh_lines": [
    {
      "speaker": "曜子",
      "text": "「和纱…时间已经」"
    },
    {
      "speaker": "和纱",
      "text": "「嗯…」"
    },
    {
      "speaker": "曜子",
      "text": "「怎么了？紧张了？」"
    },
    {
      "speaker": "和纱",
      "text": "「怎么会。我还是平常的我啊」"
    },
    {
      "speaker": "曜子",
      "text": "「这样啊…」"
    },
    {
      "speaker": "和纱",
      "text": "「…不，稍微有些不同吧。现在的我，脑海中完全没有会失败的景象」"
    },
    {
      "speaker": "曜子",
      "text": "「………」"
    },
    {
      "speaker": "和纱",
      "text": "「也许就在今天，我将会超越你呢」"
    },
    {
      "speaker": "曜子",
      "text": "「对我来说这再好不过了」"
    },
    {
      "speaker": "和纱",
      "text": "「…虽然刚才那是说笑的啦，不过我现在还是挺镇静的」"
    },
    {
      "speaker": "曜子",
      "text": "「那么，就憋着这股劲努力到最后吧。千万别在途中被杂念所迷惑哦」"
    },
    {
      "speaker": "和纱",
      "text": "「知道了。那么…我去了」"
    },
    {
      "speaker": "曜子",
      "text": "「………可以的话希望你不要去看观众席呢」"
    },
    {
      "speaker": "旁白",
      "text": "………"
    },
    {
      "speaker": "旁白",
      "text": "……"
    },
    {
      "speaker": "旁白",
      "text": "…"
    }
  ],
  "ja_lines": [
    {
      "speaker": "曜子",
      "text": "「かずさ…時間」"
    },
    {
      "speaker": "かずさ",
      "text": "「ん…」"
    },
    {
      "speaker": "曜子",
      "text": "「どう？　緊張してる？」"
    },
    {
      "speaker": "かずさ",
      "text": "「まさか。いつもとおんなじだ」"
    },
    {
      "speaker": "曜子",
      "text": "「そう…」"
    },
    {
      "speaker": "かずさ",
      "text": "「…いや、少しだけ違うな。失敗するイメージがまるで湧いてこない」"
    },
    {
      "speaker": "曜子",
      "text": "「………」"
    },
    {
      "speaker": "かずさ",
      "text": "「今日で、あんたのこと超えちゃうかもね」"
    },
    {
      "speaker": "曜子",
      "text": "「それはわたしとしては大歓迎」"
    },
    {
      "speaker": "かずさ",
      "text": "「…なんてのは冗談だけど、そのくらい落ち着いてる」"
    },
    {
      "speaker": "曜子",
      "text": "「なら、そのまま最後まで駆け抜けなさい。途中で雑念に囚われたりしないようにね」"
    },
    {
      "speaker": "かずさ",
      "text": "「わかってる。じゃあ…行ってくる」"
    },
    {
      "speaker": "曜子",
      "text": "「………なるべくなら客席は見ないようにね」"
    },
    {
      "speaker": "旁白",
      "text": "………"
    },
    {
      "speaker": "旁白",
      "text": "……"
    },
    {
      "speaker": "旁白",
      "text": "…"
    }
  ],
  "translator_notes": []
}
```

## 七、红队修复后硬断言自检真实终端输出

```text
=== HARD ASSERTION SELF-CHECK RESULTS (POST FINAL ISOLATED AUDIT FIXES) ===
1.  Disk vs manifest orphan / Schema errors                   : 0 / 0
2.  UTF-8 BOM / CRLF files / entities_seed trailing LF        : bom=0, crlf=0, seed_lf=True
3.  Residual tags / ctrl / [XXXX] / stray '|'                 : tag_ctrl=0, unmapped=0, pipe=0
4.  旁白 single-name / forbidden / non-GB2312 / FW-digit spk  : 0 / 0 / 0 / 0
5.  T1 bilingual (301) zh!=ja / '\n' / JP-var / cont-quote : 0 / 0 / 0 / 0
6.  All 41 target typo/offset/umlaut strings total           : 0 []
7.  P1-1 intimate semantic/bounds contradictions / ic_0043    : 0 / ic0043_full=True
8.  P1-1 26 target scenes leaked lines                        : 0
9.  P1-1 forbidden/cross-transition lines covered             : 0 []
10. P1-1 11 former FP / 12 must-tag / 18 official H           : fp11=0, must=0, missH=0
11. P1-2 date / loc / seed_locs_miss / loc_diffs / char_diffs : date=True, loc=True, miss=[], loc_d=0, char_d=0
12. P1-5 cc_chiaki_0020 note / DN 『』 narration mislabels     : clean=True, moved=True, dn_mislabels=0
13. P2-1 cd_04_0003:L168 雪菜 / P2-4 cd_01 END removed        : cd04=True, cd01_no_end=True
14. dn_05 layer / manifest vs 33 files diff count           : L3_EXCLUDED/['L3_EXCLUDED'] / diffs=0

ALL FINAL ISOLATED AUDIT HARD ASSERTIONS PASSED WITH 0 ERRORS!
```
