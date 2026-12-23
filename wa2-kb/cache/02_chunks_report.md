# Step 2A — 全量确定性二次细切校验报告 (`02_chunks_report.md`)

## 1. 核心硬自检断言

| 校验项 | 结果 | 详情 |
| :--- | :--- | :--- |
| 权威文档数（严格按 `manifest.yaml`） | PASS | `33` 篇文档 / `323` 个原生场景 |
| 切分总块数（目标 `2,500–3,800`） | PASS | **`2752`** 块 |
| 零丢字校验（总行数） | PASS | 切分后 `84,779` 行 == 原始 `84,779` 行（100% 相等） |
| 零丢字校验（总中文字数） | PASS | 切分后 `1,865,107` 字 == 原始 `1,865,107` 字（100% 相等） |
| 双语对齐校验（T1 `has_ja == true`） | PASS | 已校验 `2,648` 块，异常数 `0` |
| 行级 `intimate_line_ranges` 约定 | PASS | 实测确认 0-based 闭区间 `[start, end]`，切分前已按起止边界硬隔离，零混合块 |

## 2. 分层与安全级别分布

### 按 Layer 分布

| Layer | 块数 | 占比 |
| :--- | ---: | ---: |
| `L1_REALITY` | 1,508 | 54.8% |
| `L2_NIGHTMARE` | 411 | 14.9% |
| `L3_EXCLUDED` | 833 | 30.3% |

### 按 Safety Level 分布

| Safety Level | 块数 | 占比 |
| :--- | ---: | ---: |
| `normal` | 2,446 | 88.9% |
| `intimate` | 306 | 11.1% |

## 3. 单块中文字数分布

| 统计指标 | 数值 |
| :--- | ---: |
| Min | 5 |
| P10 | 617 |
| P50 (Median) | 682 |
| Mean | 677.7 |
| P90 | 755 |
| Max | 965 |
| 落在 `600–800` 字 | 2,603 (94.6%) |
| 落在 `500–1,000` 字 | 2,705 (98.3%) |
| `< 500` 字（短场景/短隔离段） | 47 (1.7%) |
| `> 1,000` 字 | 0 (0.0%) |

## 4. 33 篇文档切分明细

| `doc_id` | Layer | Tier | 原生场景数 | 切分块数 | 中文字数 | `intimate` 块数 |
| :--- | :--- | :---: | ---: | ---: | ---: | ---: |
| `ic` | `L1_REALITY` | T1 | 56 | 329 | 218,609 | 12 |
| `cc_common` | `L1_REALITY` | T1 | 26 | 290 | 197,338 | 3 |
| `cc_setsuna` | `L1_REALITY` | T1 | 20 | 215 | 147,602 | 50 |
| `cc_koharu` | `L3_EXCLUDED` | T1 | 33 | 214 | 145,792 | 35 |
| `cc_chiaki` | `L3_EXCLUDED` | T1 | 24 | 211 | 141,725 | 38 |
| `cc_mari` | `L3_EXCLUDED` | T1 | 19 | 208 | 141,075 | 45 |
| `coda_common` | `L1_REALITY` | T1 | 37 | 356 | 243,803 | 32 |
| `coda_setsuna_te` | `L1_REALITY` | T1 | 17 | 124 | 85,528 | 11 |
| `coda_kazusa_te` | `L2_NIGHTMARE` | T1 | 13 | 135 | 92,488 | 1 |
| `coda_cheating` | `L2_NIGHTMARE` | T1 | 11 | 180 | 121,385 | 72 |
| `coda_ne` | `L2_NIGHTMARE` | T1 | 1 | 2 | 1,567 | 0 |
| `mas_setsuna` | `L1_REALITY` | T1 | 4 | 27 | 18,628 | 0 |
| `dn_idol_who_forgot_song` | `L1_REALITY` | T1 | 5 | 76 | 50,239 | 4 |
| `dn_after_festival_30min` | `L1_REALITY` | T1 | 4 | 13 | 8,164 | 0 |
| `dn_his_god_savior` | `L1_REALITY` | T1 | 2 | 7 | 4,832 | 0 |
| `dn_unforgettable_love_reached` | `L1_REALITY` | T1 | 1 | 9 | 6,356 | 0 |
| `dn_no_longer_wa_season` | `L3_EXCLUDED` | T1 | 1 | 7 | 5,209 | 0 |
| `dn_setsuna_festival_ambassador` | `L1_REALITY` | T1 | 1 | 11 | 7,306 | 0 |
| `dn_fukudaiten` | `L2_NIGHTMARE` | T1 | 10 | 94 | 64,955 | 0 |
| `dn_snow_melts_snow_falls` | `L3_EXCLUDED` | T1 | 5 | 74 | 49,537 | 1 |
| `dn_twinkle_snow` | `L3_EXCLUDED` | T1 | 10 | 56 | 37,657 | 0 |
| `dn_koharu_after` | `L3_EXCLUDED` | T1 | 1 | 10 | 7,146 | 0 |
| `cd_lifetime_happiness_setsuna` | `L1_REALITY` | T3 | 1 | 2 | 1,008 | 2 |
| `cd_before_festival_24h` | `L1_REALITY` | T3 | 7 | 19 | 12,331 | 0 |
| `cd_festival_day_under_stage` | `L1_REALITY` | T3 | 1 | 14 | 9,402 | 0 |
| `cd_triumph_2days_1night` | `L1_REALITY` | T3 | 4 | 13 | 8,749 | 0 |
| `cd_houjou_fm_radio` | `L1_REALITY` | T3 | 3 | 3 | 1,230 | 0 |
| `cd_reunion_atonement_newyear` | `L3_EXCLUDED` | T3 | 1 | 6 | 4,059 | 0 |
| `interview_4gamer_ps3_maruto` | `L3_EXCLUDED` | T3 | 1 | 19 | 12,801 | 0 |
| `interview_anican_free_maruto` | `L3_EXCLUDED` | T3 | 1 | 5 | 3,199 | 0 |
| `interview_gemaga_mar_post_release` | `L3_EXCLUDED` | T3 | 1 | 12 | 8,443 | 0 |
| `interview_dengeki_ps_nov8` | `L3_EXCLUDED` | T3 | 1 | 6 | 3,888 | 0 |
| `interview_dengeki_ps_aug30` | `L3_EXCLUDED` | T3 | 1 | 5 | 3,056 | 0 |
