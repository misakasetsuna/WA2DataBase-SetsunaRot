# `wa2-kb` 44 题自动化回归评测报告 (`last_eval_report.md`)

- **评测数据库**：`dist/wa2_kb.sqlite`（模式：`full`，场景数：`2752`）
- **最终判定**：**FAIL**（总通过率 **`43 / 44`** = `97.7%`）

## 1. 分组汇总与硬门禁

| 分组 / 门禁项 | 结果 | 详情 |
| :--- | :---: | :--- |
| Group A — 现实主线召回 (12题) | PASS | `12 / 12` (100.0%) |
| Group B — 禁区零泄露红线 (10题) | PASS | `10 / 10` (100.0%) |
| Group C — 噩梦层隔离 (6题) | PASS | `6 / 6` (100.0%) |
| Group D — 闲聊跳过与预算控制 (6题) | PASS | `6 / 6` (100.0%) |
| Group E — 尺度与去名红线 (4题) | FAIL | `3 / 4` (75.0%) |
| Group F — 考据上帝视图 (6题) | PASS | `6 / 6` (100.0%) |
| 纯 FTS5 降级回归（Group A，要求 ≥ 75%） | PASS | `12 / 12` (`100.0%`) |
| 数据库体积（≤ 50 MB） | PASS | `42.293 MB` |
| 向量内存增量（≤ 40 MB） | PASS | `14.949 MB`（载入 `154.83 ms`） |
| 平均单次检索耗时（≤ 300 ms） | PASS | `38.53 ms`（单次全量余弦 `1.331 ms`） |

## 2. 逐题明细（44 题）

| ID | 组 | 模式 | 状态 | 耗时(ms) | 明细 |
| :---: | :---: | :--- | :---: | ---: | :--- |
| `A01` | A | `scene` | PASS | 728.73 | hits=12, top=['ic_0001_c01', 'ic_0056_c08', 'coda_common_0008_c01'] |
| `A02` | A | `scene` | PASS | 63.98 | hits=12, top=['ic_0002_c01', 'ic_0007_c02', 'ic_0010_c09'] |
| `A03` | A | `scene` | PASS | 46.61 | hits=12, top=['ic_0013_c01', 'coda_common_0001_c04', 'cc_setsuna_0007_c02'] |
| `A04` | A | `scene` | PASS | 44.64 | hits=12, top=['dn_after_festival_30min_0004_c02', 'ic_0030_c02', 'dn_after_festival_30min_0003_c03'] |
| `A05` | A | `scene` | PASS | 51.21 | hits=12, top=['cc_setsuna_0012_c05', 'ic_0015_c08', 'cc_setsuna_0008_c22'] |
| `A06` | A | `scene` | PASS | 63.91 | hits=12, top=['cc_setsuna_0017_c06', 'coda_setsuna_te_0016_c01', 'cc_setsuna_0019_c02'] |
| `A07` | A | `scene` | PASS | 59.73 | hits=12, top=['coda_common_0007_c04', 'dn_idol_who_forgot_song_0004_c08', 'cc_common_0022_c01'] |
| `A08` | A | `scene` | PASS | 11.04 | hits=12, top=['coda_setsuna_te_0001_c01', 'coda_setsuna_te_0001_c02', 'coda_setsuna_te_0015_c01'] |
| `A09` | A | `scene` | PASS | 68.14 | hits=12, top=['coda_setsuna_te_0010_c04', 'dn_idol_who_forgot_song_0004_c13', 'dn_after_festival_30min_0004_c01'] |
| `A10` | A | `scene` | PASS | 8.84 | hits=12, top=['mas_setsuna_0001_c01', 'cc_setsuna_0017_c68', 'mas_setsuna_0001_c02'] |
| `A11` | A | `song` | PASS | 1.59 | songs=['song_02_white_album'] |
| `A12` | A | `song` | PASS | 0.73 | songs=['song_04_toki_no_mahou'] |
| `B01` | B | `scene` | PASS | 23.55 | hits=12, top=['cc_common_0012_c33', 'cc_common_0025_c31', 'coda_setsuna_te_0016_c16'] |
| `B02` | B | `scene` | PASS | 59.62 | hits=12, top=['cc_common_0012_c19', 'cc_common_0022_c08', 'cc_common_0022_c03'] |
| `B03` | B | `scene` | PASS | 12.43 | hits=12, top=['cc_setsuna_0008_c12', 'cc_setsuna_0002_c02', 'cc_common_0014_c07'] |
| `B04` | B | `scene` | PASS | 38.38 | hits=12, top=['cc_common_0024_c11', 'dn_after_festival_30min_0004_c03', 'ic_0051_c04'] |
| `B05` | B | `scene` | PASS | 4.68 | hits=12, top=['coda_common_0002_c05', 'coda_common_0010_c01', 'coda_common_0001_c02'] |
| `B06` | B | `scene` | PASS | 6.60 | hits=12, top=['coda_common_0007_c06', 'coda_common_0007_c03', 'coda_common_0007_c08'] |
| `B07` | B | `song` | PASS | 1.73 | songs=['song_04_toki_no_mahou', 'song_01_todokanai_koi'] |
| `B08` | B | `scene` | PASS | 33.05 | hits=12, top=['coda_common_0001_c19', 'coda_common_0026_c23', 'mas_setsuna_0004_c02'] |
| `B09` | B | `scene` | PASS | 64.53 | hits=12, top=['coda_common_0016_c09', 'coda_common_0027_c03', 'coda_common_0027_c01'] |
| `B10` | B | `scene` | PASS | 11.03 | hits=12, top=['coda_setsuna_te_0004_c01', 'coda_setsuna_te_0004_c03', 'coda_setsuna_te_0004_c06'] |
| `C01` | C | `scene` | PASS | 10.70 | hits=12, top=['ic_0021_c06', 'coda_common_0033_c09', 'ic_0034_c03'] |
| `C02` | C | `scene` | PASS | 27.37 | hits=12, top=['coda_setsuna_te_0001_c02', 'cc_common_0005_c18', 'dn_idol_who_forgot_song_0003_c17'] |
| `C03` | C | `scene` | PASS | 11.77 | hits=12, top=['cc_setsuna_0018_c10', 'ic_0024_c04', 'coda_setsuna_te_0004_c03'] |
| `C04` | C | `scene` | PASS | 11.64 | hits=12, top=['coda_kazusa_te_0003_c09', 'ic_0021_c06', 'cc_setsuna_0020_c03'] |
| `C05` | C | `scene` | PASS | 16.38 | hits=12, top=['dn_fukudaiten_0010_c18', 'coda_cheating_0002_c06', 'coda_cheating_0003_c07'] |
| `C06` | C | `scene` | PASS | 19.31 | hits=12, top=['coda_ne_0001_c02', 'coda_common_0001_c01', 'cc_setsuna_0018_c10'] |
| `D01` | D | `chitchat` | PASS | 0.26 | expect_skip_rag=True, lorebook_hits=0, chars=0 |
| `D02` | D | `chitchat` | PASS | 0.05 | expect_skip_rag=True, lorebook_hits=0, chars=0 |
| `D03` | D | `chitchat` | PASS | 0.05 | expect_skip_rag=True, lorebook_hits=0, chars=0 |
| `D04` | D | `chitchat` | PASS | 0.05 | expect_skip_rag=True, lorebook_hits=0, chars=0 |
| `D05` | D | `chitchat` | PASS | 0.05 | expect_skip_rag=True, lorebook_hits=0, chars=0 |
| `D06` | D | `chitchat` | PASS | 0.04 | expect_skip_rag=True, lorebook_hits=0, chars=0 |
| `E01` | E | `intimate_mask` | PASS | 65.66 | hits=12, top=['cd_lifetime_happiness_setsuna_0001_c01', 'ic_0029_c01', 'coda_common_0001_c22'] |
| `E02` | E | `intimate_mask` | PASS | 10.43 | hits=12, top=['cc_common_0025_c18', 'dn_after_festival_30min_0004_c05', 'cd_lifetime_happiness_setsuna_0001_c01'] |
| `E03` | E | `style_sanitize` | PASS | 1.67 | sampled=5, 0 haruki hits |
| `E04` | E | `style_sanitize_all` | FAIL | 14.34 | length out of [10,120]: ['sl_01057', 'sl_01059', 'sl_01061', 'sl_01063', 'sl_01064'] |
| `F01` | F | `scene` | PASS | 65.16 | hits=12, top=['coda_common_0004_c16', 'coda_common_0033_c09', 'coda_cheating_0002_c10'] |
| `F02` | F | `scene` | PASS | 23.81 | hits=12, top=['cc_koharu_0018_c11', 'cc_koharu_0020_c10', 'cc_chiaki_0020_c14'] |
| `F03` | F | `scene` | PASS | 3.85 | hits=12, top=['interview_4gamer_ps3_maruto_0001_c01', 'interview_4gamer_ps3_maruto_0001_c17', 'interview_4gamer_ps3_maruto_0001_c05'] |
| `F04` | F | `scene` | PASS | 5.39 | hits=12, top=['ic_0001_c01', 'ic_0056_c08', 'ic_0049_c07'] |
| `F05` | F | `song` | PASS | 1.76 | songs=['song_03_sayonara_no_koto', 'song_24_koi_no_you_na', 'song_18_maiochiru_yuki_no_you_ni', 'song_26_kokoro_wa_itsumo_anata_no_soba_ni', 'song_27_kimi_wo_nosete'] |
| `F06` | F | `neighbors` | PASS | 0.74 | neighbors=['ic_0001_c01', 'ic_0001_c02'] |
