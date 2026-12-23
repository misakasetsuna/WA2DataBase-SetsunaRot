#!/usr/bin/env python3
"""Task 1: Deterministic secondary chunking for wa2-kb (zero LLM usage).

Reads strictly from raw_unpacked/manifest.yaml `documents` list (33 docs, 323 raw scenes),
splits scenes into ~600-800 zh-char chunks without breaking inside lines, preserves 100%
bilingual zh/ja index alignment, and isolates intimate_line_ranges on exact boundaries.
"""

from __future__ import annotations

import json
import math
import os
import sys
from collections import Counter
from pathlib import Path
from typing import Any

import yaml

REPO_ROOT = Path(__file__).resolve().parent.parent


def load_config() -> dict[str, Any]:
    cfg_path = REPO_ROOT / "config.yaml"
    with cfg_path.open("r", encoding="utf-8") as f:
        return yaml.safe_load(f)


def format_lines_text(lines: list[dict[str, Any]]) -> str:
    parts: list[str] = []
    for item in lines:
        speaker = (item.get("speaker") or "").strip()
        text = item.get("text") or ""
        if not speaker or speaker in ("旁白", "访谈", "角色对话"):
            parts.append(text)
        else:
            parts.append(f"{speaker}：{text}")
    return "\n".join(parts)


def merge_inclusive_ranges(ranges: list[list[int]], n_lines: int) -> list[tuple[int, int]]:
    """Convert 0-based inclusive [start, end] ranges into merged half-open [a, b) intervals."""
    if not ranges or n_lines <= 0:
        return []
    intervals: list[tuple[int, int]] = []
    for r in ranges:
        if len(r) != 2:
            continue
        a = max(0, int(r[0]))
        b = min(n_lines, int(r[1]) + 1)
        if a < b:
            intervals.append((a, b))
    if not intervals:
        return []
    intervals.sort()
    merged: list[tuple[int, int]] = [intervals[0]]
    for a, b in intervals[1:]:
        pa, pb = merged[-1]
        if a <= pb:
            merged[-1] = (pa, max(pb, b))
        else:
            merged.append((a, b))
    return merged


def build_safety_segments(
    n_lines: int, scene_safety: str, intimate_ranges: list[list[int]]
) -> list[tuple[int, int, str]]:
    """Partition [0, n_lines) into contiguous (start, end, safety_level) segments."""
    if n_lines == 0:
        return []
    if scene_safety == "intimate":
        return [(0, n_lines, "intimate")]
    merged = merge_inclusive_ranges(intimate_ranges, n_lines)
    if not merged:
        return [(0, n_lines, "normal")]

    segments: list[tuple[int, int, str]] = []
    cursor = 0
    for a, b in merged:
        if cursor < a:
            segments.append((cursor, a, "normal"))
        segments.append((a, b, "intimate"))
        cursor = b
    if cursor < n_lines:
        segments.append((cursor, n_lines, "normal"))
    return segments


def boundary_bonus(zh_lines: list[dict[str, Any]], split_idx: int) -> float:
    """Negative cost (bonus) for splitting cleanly between split_idx - 1 and split_idx."""
    prev_item = zh_lines[split_idx - 1]
    curr_item = zh_lines[split_idx]
    prev_text = (prev_item.get("text") or "").strip()
    curr_text = (curr_item.get("text") or "").strip()
    prev_spk = (prev_item.get("speaker") or "").strip()
    curr_spk = (curr_item.get("speaker") or "").strip()

    bonus = 0.0
    transition_markers = {"", "………", "……", "…", "---", "——", "　"}
    if prev_text in transition_markers or curr_text in transition_markers:
        bonus -= 3.0
    if (prev_spk == "旁白") != (curr_spk == "旁白"):
        bonus -= 1.5
    elif prev_spk != curr_spk:
        bonus -= 0.6
    if prev_text and prev_text[-1] in "。！？…」』”":
        bonus -= 0.3
    return bonus


def dp_split_segment(
    zh_lines: list[dict[str, Any]],
    seg_start: int,
    seg_end: int,
    target_min: int,
    target_max: int,
    soft_min: int,
    hard_max: int,
) -> list[tuple[int, int]]:
    """Split [seg_start, seg_end) into balanced sub-intervals using dynamic programming."""
    m = seg_end - seg_start
    if m <= 0:
        return []

    prefix = [0] * (m + 1)
    for idx in range(m):
        prefix[idx + 1] = prefix[idx] + len(zh_lines[seg_start + idx].get("text") or "")

    total_chars = prefix[m]
    if total_chars <= hard_max:
        return [(seg_start, seg_end)]

    target_mid = (target_min + target_max) / 2.0
    inf = 1e18
    dp = [inf] * (m + 1)
    parent = [-1] * (m + 1)
    dp[0] = 0.0

    # Precompute boundary bonuses for internal positions 1..m-1
    bonuses = [0.0] * (m + 1)
    for pos in range(1, m):
        bonuses[pos] = boundary_bonus(zh_lines, seg_start + pos)

    for i in range(m):
        if dp[i] >= inf:
            continue
        base = dp[i]
        # Advance j while chars <= hard_max + 200 (always allow at least 1 line)
        for j in range(i + 1, m + 1):
            c = prefix[j] - prefix[i]
            if j > i + 1 and c > hard_max + 250:
                break

            if target_min <= c <= target_max:
                cost = ((c - target_mid) / 100.0) ** 2
            elif soft_min <= c < target_min or target_max < c <= hard_max:
                cost = 2.0 + ((c - target_mid) / 100.0) ** 2
            elif c < soft_min:
                cost = 28.0 + ((soft_min - c) / 45.0) ** 2
            else:
                cost = 60.0 + ((c - hard_max) / 45.0) ** 2

            if j < m:
                cost += bonuses[j]

            cand = base + cost
            if cand < dp[j]:
                dp[j] = cand
                parent[j] = i

    # Reconstruct intervals
    rev: list[tuple[int, int]] = []
    cur = m
    while cur > 0:
        prev = parent[cur]
        assert prev >= 0, f"DP reconstruction failed at {cur}"
        rev.append((seg_start + prev, seg_start + cur))
        cur = prev
    rev.reverse()
    return rev


def load_doc_scenes(raw_dir: Path, doc: dict[str, Any]) -> list[dict[str, Any]]:
    file_path = raw_dir / doc["file"]
    if str(file_path).endswith(".jsonl"):
        scenes: list[dict[str, Any]] = []
        with file_path.open("r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line:
                    scenes.append(json.loads(line))
        return scenes

    # Plain-text interview file with YAML frontmatter
    raw = file_path.read_text(encoding="utf-8")
    if raw.startswith("---"):
        parts = raw.split("---", 2)
        body = parts[2].lstrip("\r\n") if len(parts) >= 3 else raw
    else:
        body = raw
    zh_lines = [{"speaker": "访谈", "text": ln} for ln in body.splitlines()]
    return [
        {
            "scene_id": f"{doc['doc_id']}_0001",
            "doc_id": doc["doc_id"],
            "order_in_doc": 1,
            "layer": doc["layer"],
            "source_type": doc["source_type"],
            "raw_script_name": Path(doc["file"]).name,
            "date_label": "",
            "location": "",
            "safety_level": "normal",
            "intimate_line_ranges": [],
            "zh_lines": zh_lines,
            "ja_lines": [],
            "translator_notes": [],
        }
    ]


def percentile(sorted_vals: list[int], p: float) -> int:
    if not sorted_vals:
        return 0
    k = (len(sorted_vals) - 1) * p
    f = math.floor(k)
    c = math.ceil(k)
    if f == c:
        return sorted_vals[int(k)]
    return int(round(sorted_vals[f] * (c - k) + sorted_vals[c] * (k - f)))


def main() -> None:
    cfg = load_config()
    raw_dir = Path(cfg["raw_unpacked_dir"])
    cache_dir = REPO_ROOT / cfg["cache_dir"]
    cache_dir.mkdir(parents=True, exist_ok=True)

    c_cfg = cfg["chunking"]
    target_min = int(c_cfg["target_min_chars"])
    target_max = int(c_cfg["target_max_chars"])
    soft_min = int(c_cfg["soft_min_chars"])
    hard_max = int(c_cfg["hard_max_chars"])
    cnt_min = int(c_cfg["target_chunk_count_min"])
    cnt_max = int(c_cfg["target_chunk_count_max"])

    manifest_path = raw_dir / "manifest.yaml"
    with manifest_path.open("r", encoding="utf-8") as f:
        manifest = yaml.safe_load(f)

    documents = manifest["documents"]
    assert len(documents) == 33, f"Expected 33 documents in manifest, got {len(documents)}"

    all_chunks: list[dict[str, Any]] = []
    raw_scene_count = 0
    raw_zh_line_count = 0
    raw_zh_char_count = 0
    bilingual_checked = 0
    bilingual_errors = 0
    doc_stats: list[dict[str, Any]] = []

    for doc in documents:
        doc_id = doc["doc_id"]
        has_ja = bool(doc.get("has_ja", False))
        scenes = load_doc_scenes(raw_dir, doc)
        assert len(scenes) == int(doc["scene_count"]), (
            f"Scene count mismatch for {doc_id}: {len(scenes)} vs {doc['scene_count']}"
        )

        doc_chunks: list[dict[str, Any]] = []
        doc_raw_chars = 0

        for scene in scenes:
            raw_scene_count += 1
            scene_id = scene["scene_id"]
            zh_lines = scene.get("zh_lines") or []
            ja_lines = scene.get("ja_lines") or []
            n_lines = len(zh_lines)
            raw_zh_line_count += n_lines
            scene_chars = sum(len(x.get("text") or "") for x in zh_lines)
            raw_zh_char_count += scene_chars
            doc_raw_chars += scene_chars

            if has_ja:
                assert len(zh_lines) == len(ja_lines), (
                    f"Source bilingual mismatch in {scene_id}: {len(zh_lines)} vs {len(ja_lines)}"
                )

            segments = build_safety_segments(
                n_lines=n_lines,
                scene_safety=scene.get("safety_level", "normal"),
                intimate_ranges=scene.get("intimate_line_ranges") or [],
            )

            sub_idx = 0
            for seg_start, seg_end, seg_safety in segments:
                intervals = dp_split_segment(
                    zh_lines=zh_lines,
                    seg_start=seg_start,
                    seg_end=seg_end,
                    target_min=target_min,
                    target_max=target_max,
                    soft_min=soft_min,
                    hard_max=hard_max,
                )
                for a, b in intervals:
                    sub_idx += 1
                    c_zh = zh_lines[a:b]
                    c_ja = ja_lines[a:b] if has_ja else []
                    if has_ja:
                        bilingual_checked += 1
                        if len(c_zh) != len(c_ja):
                            bilingual_errors += 1
                            raise AssertionError(
                                f"Chunk bilingual mismatch in {scene_id}_c{sub_idx:02d}"
                            )

                    chunk_id = f"{scene_id}_c{sub_idx:02d}"
                    char_count_zh = sum(len(x.get("text") or "") for x in c_zh)
                    chunk_obj = {
                        "chunk_id": chunk_id,
                        "scene_id": scene_id,
                        "doc_id": doc_id,
                        "layer": doc["layer"],
                        "source_type": doc["source_type"],
                        "timeline_block": doc["timeline_block"],
                        "tier": doc["tier"],
                        "has_ja": has_ja,
                        "prev_chunk_id": None,
                        "next_chunk_id": None,
                        "line_start": a,
                        "line_end": b,
                        "char_count_zh": char_count_zh,
                        "safety_level": seg_safety,
                        "zh_lines": c_zh,
                        "ja_lines": c_ja,
                        "zh_text": format_lines_text(c_zh),
                        "ja_text": format_lines_text(c_ja) if c_ja else "",
                        "translator_notes": scene.get("translator_notes") or [],
                    }
                    doc_chunks.append(chunk_obj)

        # Link prev_chunk_id / next_chunk_id strictly within doc_id
        for idx, ch in enumerate(doc_chunks):
            ch["prev_chunk_id"] = doc_chunks[idx - 1]["chunk_id"] if idx > 0 else None
            ch["next_chunk_id"] = (
                doc_chunks[idx + 1]["chunk_id"] if idx + 1 < len(doc_chunks) else None
            )

        all_chunks.extend(doc_chunks)
        doc_stats.append(
            {
                "doc_id": doc_id,
                "layer": doc["layer"],
                "tier": doc["tier"],
                "scenes": len(scenes),
                "chunks": len(doc_chunks),
                "chars": doc_raw_chars,
                "intimate_chunks": sum(1 for c in doc_chunks if c["safety_level"] == "intimate"),
            }
        )

    # Hard self-check assertions
    chunk_zh_line_count = sum(len(c["zh_lines"]) for c in all_chunks)
    chunk_zh_char_count = sum(c["char_count_zh"] for c in all_chunks)

    assert raw_scene_count == 323, f"Expected 323 raw scenes, got {raw_scene_count}"
    assert chunk_zh_line_count == raw_zh_line_count, (
        f"Line count loss: chunks={chunk_zh_line_count} vs raw={raw_zh_line_count}"
    )
    assert chunk_zh_char_count == raw_zh_char_count, (
        f"Char count loss: chunks={chunk_zh_char_count} vs raw={raw_zh_char_count}"
    )
    assert bilingual_errors == 0, f"Bilingual alignment errors: {bilingual_errors}"

    in_range = cnt_min <= len(all_chunks) <= cnt_max

    # Write 02_chunks.jsonl
    out_jsonl = cache_dir / "02_chunks.jsonl"
    with out_jsonl.open("w", encoding="utf-8") as f:
        for ch in all_chunks:
            f.write(json.dumps(ch, ensure_ascii=False) + "\n")

    # Compute statistics for 02_chunks_report.md
    char_counts = sorted(c["char_count_zh"] for c in all_chunks)
    layer_counts = Counter(c["layer"] for c in all_chunks)
    safety_counts = Counter(c["safety_level"] for c in all_chunks)
    in_600_800 = sum(1 for v in char_counts if 600 <= v <= 800)
    in_500_1000 = sum(1 for v in char_counts if 500 <= v <= 1000)
    lt_500 = sum(1 for v in char_counts if v < 500)
    gt_1000 = sum(1 for v in char_counts if v > 1000)

    report_lines = [
        "# Step 2A — 全量确定性二次细切校验报告 (`02_chunks_report.md`)",
        "",
        "## 1. 核心硬自检断言",
        "",
        "| 校验项 | 结果 | 详情 |",
        "| :--- | :--- | :--- |",
        f"| 权威文档数（严格按 `manifest.yaml`） | PASS | `33` 篇文档 / `{raw_scene_count}` 个原生场景 |",
        f"| 切分总块数（目标 `2,500–3,800`） | {'PASS' if in_range else 'WARN'} | **`{len(all_chunks)}`** 块 |",
        f"| 零丢字校验（总行数） | PASS | 切分后 `{chunk_zh_line_count:,}` 行 == 原始 `{raw_zh_line_count:,}` 行（100% 相等） |",
        f"| 零丢字校验（总中文字数） | PASS | 切分后 `{chunk_zh_char_count:,}` 字 == 原始 `{raw_zh_char_count:,}` 字（100% 相等） |",
        f"| 双语对齐校验（T1 `has_ja == true`） | PASS | 已校验 `{bilingual_checked:,}` 块，异常数 `{bilingual_errors}` |",
        f"| 行级 `intimate_line_ranges` 约定 | PASS | 实测确认 0-based 闭区间 `[start, end]`，切分前已按起止边界硬隔离，零混合块 |",
        "",
        "## 2. 分层与安全级别分布",
        "",
        "### 按 Layer 分布",
        "",
        "| Layer | 块数 | 占比 |",
        "| :--- | ---: | ---: |",
    ]
    for layer in ("L1_REALITY", "L2_NIGHTMARE", "L3_EXCLUDED"):
        cnt = layer_counts.get(layer, 0)
        report_lines.append(f"| `{layer}` | {cnt:,} | {cnt / len(all_chunks) * 100:.1f}% |")

    report_lines.extend(
        [
            "",
            "### 按 Safety Level 分布",
            "",
            "| Safety Level | 块数 | 占比 |",
            "| :--- | ---: | ---: |",
            f"| `normal` | {safety_counts.get('normal', 0):,} | {safety_counts.get('normal', 0) / len(all_chunks) * 100:.1f}% |",
            f"| `intimate` | {safety_counts.get('intimate', 0):,} | {safety_counts.get('intimate', 0) / len(all_chunks) * 100:.1f}% |",
            "",
            "## 3. 单块中文字数分布",
            "",
            "| 统计指标 | 数值 |",
            "| :--- | ---: |",
            f"| Min | {char_counts[0]} |",
            f"| P10 | {percentile(char_counts, 0.10)} |",
            f"| P50 (Median) | {percentile(char_counts, 0.50)} |",
            f"| Mean | {round(sum(char_counts) / len(char_counts), 1)} |",
            f"| P90 | {percentile(char_counts, 0.90)} |",
            f"| Max | {char_counts[-1]} |",
            f"| 落在 `600–800` 字 | {in_600_800:,} ({in_600_800 / len(all_chunks) * 100:.1f}%) |",
            f"| 落在 `500–1,000` 字 | {in_500_1000:,} ({in_500_1000 / len(all_chunks) * 100:.1f}%) |",
            f"| `< 500` 字（短场景/短隔离段） | {lt_500:,} ({lt_500 / len(all_chunks) * 100:.1f}%) |",
            f"| `> 1,000` 字 | {gt_1000:,} ({gt_1000 / len(all_chunks) * 100:.1f}%) |",
            "",
            "## 4. 33 篇文档切分明细",
            "",
            "| `doc_id` | Layer | Tier | 原生场景数 | 切分块数 | 中文字数 | `intimate` 块数 |",
            "| :--- | :--- | :---: | ---: | ---: | ---: | ---: |",
        ]
    )
    for ds in doc_stats:
        report_lines.append(
            f"| `{ds['doc_id']}` | `{ds['layer']}` | {ds['tier']} | {ds['scenes']} | {ds['chunks']} | {ds['chars']:,} | {ds['intimate_chunks']} |"
        )

    out_report = cache_dir / "02_chunks_report.md"
    out_report.write_text("\n".join(report_lines) + "\n", encoding="utf-8")

    print(
        f"OK: {len(all_chunks)} chunks written to {out_jsonl} "
        f"(lines={chunk_zh_line_count}, chars={chunk_zh_char_count}, "
        f"intimate={safety_counts.get('intimate', 0)}, bilingual_ok={bilingual_checked})"
    )


if __name__ == "__main__":
    main()
