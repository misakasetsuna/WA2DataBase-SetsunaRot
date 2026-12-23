#!/usr/bin/env python3
"""Validator for Step 2B-1 deliverables: 04a_canon_anchors.yaml and 04b_lorebook.yaml."""

from __future__ import annotations

import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any

import yaml

REPO_ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = REPO_ROOT / "cache"

FOURTH_WALL_REGEX = re.compile(
    r"须谷尚子|下川直哉|米泽圆|生天目仁美|水岛大宙|上原玲奈|津田朱里|丸户史明|"
    r"AQUAPLUS|Leaf|声优|CV|通关|攻略|TE线|NE线|浮气线|"
    r"《白色相簿2》|(?<![A-Za-z0-9])(?:IC|CC|Coda|MAS)(?![A-Za-z0-9])"
)

VALID_CATEGORIES = {"character", "location", "item", "event", "song"}
VALID_LAYERS = {"L1_REALITY", "L2_NIGHTMARE", "L3_EXCLUDED"}
REQUIRED_L1_SONGS = [
    "届かない恋",
    "WHITE ALBUM",
    "時の魔法",
    "POWDER SNOW",
    "悪女",
    "深愛",
    "SOUND OF DESTINY",
]


def count_effective_chars(text: str) -> int:
    """Count non-whitespace characters in Chinese prose."""
    return len(re.sub(r"\s+", "", text))


def validate_canon_anchors() -> tuple[dict[str, Any], list[str]]:
    path = CACHE_DIR / "04a_canon_anchors.yaml"
    errors: list[str] = []
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    body = str(data.get("canon_timeline_anchors") or "").strip()
    eff_chars = count_effective_chars(body)
    raw_chars = len(body)

    if not (600 <= eff_chars <= 800):
        errors.append(f"04a_canon_anchors effective char count={eff_chars} (raw={raw_chars}), must be 600-800")

    fw_hits = FOURTH_WALL_REGEX.findall(body)
    if fw_hits:
        errors.append(f"04a_canon_anchors hit fourth-wall regex: {fw_hits}")

    # Check L1-only red lines (no CC three-girl routes or L2 nightmares)
    l1_forbidden = re.compile(r"小春线|千晶线|麻理线|冬马TE|腰斩线|不俱戴天|不共戴天|杉浦小春|和泉千晶|风冈麻理")
    l1_hits = l1_forbidden.findall(body)
    if l1_hits:
        errors.append(f"04a_canon_anchors hit L1-purity forbidden terms: {l1_hits}")

    stats = {
        "effective_chars": eff_chars,
        "raw_chars": raw_chars,
        "fourth_wall_hits": len(fw_hits),
        "l1_purity_hits": len(l1_hits),
    }
    return stats, errors


def validate_lorebook() -> tuple[dict[str, Any], list[str]]:
    path = CACHE_DIR / "04b_lorebook.yaml"
    errors: list[str] = []
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    entries = data if isinstance(data, list) else data.get("entries", [])

    if not (40 <= len(entries) <= 80):
        errors.append(f"Lorebook entry count={len(entries)}, must be 40-80")

    seen_ids: set[str] = set()
    cat_counts: Counter[str] = Counter()
    layer_counts: Counter[str] = Counter()
    content_lens: list[int] = []
    fw_hits_total = 0
    l1_song_titles_and_keys: list[str] = []

    required_fields = [
        "entry_id",
        "title",
        "category",
        "layer",
        "primary_keys",
        "aliases",
        "priority",
        "sticky_turns",
        "prevent_further_recursion",
        "content",
    ]

    for idx, entry in enumerate(entries):
        if not isinstance(entry, dict):
            errors.append(f"Entry[{idx}] is not a mapping")
            continue
        eid = str(entry.get("entry_id") or f"idx_{idx}")
        for field in required_fields:
            if field not in entry:
                errors.append(f"{eid}: missing required field '{field}'")

        if eid in seen_ids:
            errors.append(f"Duplicate entry_id: {eid}")
        seen_ids.add(eid)

        cat = str(entry.get("category") or "")
        if cat not in VALID_CATEGORIES:
            errors.append(f"{eid}: invalid category {cat!r}")
        cat_counts[cat] += 1

        layer = str(entry.get("layer") or "")
        if layer not in VALID_LAYERS:
            errors.append(f"{eid}: invalid layer {layer!r}")
        layer_counts[layer] += 1

        pkeys = entry.get("primary_keys")
        if not isinstance(pkeys, list) or len(pkeys) == 0 or not all(isinstance(k, str) and k.strip() for k in pkeys):
            errors.append(f"{eid}: primary_keys must be a non-empty list of strings")

        aliases = entry.get("aliases")
        if not isinstance(aliases, list) or not all(isinstance(a, str) for a in aliases):
            errors.append(f"{eid}: aliases must be a list of strings")

        prio = entry.get("priority")
        if not isinstance(prio, int) or not (1 <= prio <= 100):
            errors.append(f"{eid}: priority={prio!r} must be int in 1-100")

        sticky = entry.get("sticky_turns")
        if not isinstance(sticky, int) or not (4 <= sticky <= 6):
            errors.append(f"{eid}: sticky_turns={sticky!r} must be int in 4-6")

        if not isinstance(entry.get("prevent_further_recursion"), bool):
            errors.append(f"{eid}: prevent_further_recursion must be bool")

        content = str(entry.get("content") or "").strip()
        clen = count_effective_chars(content)
        content_lens.append(clen)
        if not (80 <= clen <= 150):
            errors.append(f"{eid}: content length={clen}, must be strictly 80-150 chars")

        # Fourth-wall regex scan on all L1_REALITY entries (title + keys + aliases + content)
        if layer == "L1_REALITY":
            blob = " ".join(
                [str(entry.get("title", "")), content]
                + [str(x) for x in (pkeys or [])]
                + [str(x) for x in (aliases or [])]
            )
            hits = FOURTH_WALL_REGEX.findall(blob)
            if hits:
                fw_hits_total += len(hits)
                errors.append(f"{eid}: L1 fourth-wall regex hit: {hits}")

        if cat == "song" and layer == "L1_REALITY":
            l1_song_titles_and_keys.append(
                str(entry.get("title", "")) + " " + " ".join(pkeys or [])
            )

    # Check all 7 required L1 songs exist
    joined_songs = "\n".join(l1_song_titles_and_keys)
    missing_songs = [s for s in REQUIRED_L1_SONGS if s not in joined_songs]
    if missing_songs:
        errors.append(f"Missing required L1 song entries: {missing_songs}")

    stats = {
        "total_entries": len(entries),
        "category_counts": dict(cat_counts),
        "layer_counts": dict(layer_counts),
        "content_min": min(content_lens) if content_lens else 0,
        "content_max": max(content_lens) if content_lens else 0,
        "content_avg": round(sum(content_lens) / len(content_lens), 1) if content_lens else 0.0,
        "l1_fourth_wall_hits": fw_hits_total,
        "missing_l1_songs": missing_songs,
    }
    return stats, errors


def main() -> None:
    anchor_stats, anchor_errs = validate_canon_anchors()
    lb_stats, lb_errs = validate_lorebook()

    print("=== 04a_canon_anchors.yaml ===")
    print(anchor_stats)
    if anchor_errs:
        for e in anchor_errs:
            print("  ERROR:", e)
    else:
        print("  STATUS: PASS")

    print("\n=== 04b_lorebook.yaml ===")
    print(lb_stats)
    if lb_errs:
        for e in lb_errs:
            print("  ERROR:", e)
    else:
        print("  STATUS: PASS")

    if anchor_errs or lb_errs:
        sys.exit(1)
    print("\nALL STEP 2B-1 VALIDATIONS PASSED!")


if __name__ == "__main__":
    main()
