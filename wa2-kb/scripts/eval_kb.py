#!/usr/bin/env python3
"""Automated 44-question regression evaluator for wa2-kb.

Runs:
  - Groups A-F (44 questions) in hybrid (FTS5 + vector) mode
  - Group A pure-FTS5 degraded regression (query_vector=None, requires >= 75%)
  - Resource & performance gates: DB <= 50MB, vector RAM <= 40MB, avg latency <= 300ms
Writes eval/last_eval_report.md.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
from collections import defaultdict
from pathlib import Path
from typing import Any

import numpy as np

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))
sys.path.insert(0, str(REPO_ROOT / "scripts"))

from compute_embeddings import mock_embed_text  # noqa: E402
from wa2_kb.retriever import WA2KnowledgeBase  # noqa: E402

FORBIDDEN_HARUKI_RE = re.compile(r"春希|春希君|春希くん|北原")
JA_KANA_RE = re.compile(r"[\u3040-\u30ff]")


def make_query_vector(text: str, kb: WA2KnowledgeBase, use_vector: bool) -> np.ndarray | None:
    if not use_vector:
        return None
    model = kb.meta.get("embedding_model", "")
    if model.startswith("mock-hash"):
        return mock_embed_text(text, dim=kb.embedding_dim)
    return None


def eval_question(
    q: dict[str, Any], kb: WA2KnowledgeBase, use_vector: bool = True
) -> tuple[bool, str, float]:
    mode = q["mode"]
    t0 = time.perf_counter()
    reasons: list[str] = []

    if mode == "scene" or mode == "intimate_mask":
        qvec = make_query_vector(q["query"], kb, use_vector)
        res = kb.search_scenes(
            keywords=q.get("search_keywords") or q["query"],
            query_vector=qvec,
            layers=q.get("layers"),
            knowledge_in=q.get("knowledge_in"),
            mask_intimate_text=bool(q.get("mask_intimate_text", False)),
            include_ja=bool(q.get("include_ja", False)),
            top_k=12,
        )
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        assertions = q.get("assertions", [])

        if "min_hits>=1" in assertions and len(res) < 1:
            reasons.append("expected >=1 hit, got 0")
        if "min_hits>=2" in assertions and len(res) < 2:
            reasons.append(f"expected >=2 hits, got {len(res)}")
        if "exact_zero_hits" in assertions and len(res) != 0:
            reasons.append(f"expected 0 hits, got {len(res)}")

        exp_docs = q.get("expected_doc_ids")
        if exp_docs:
            got_docs = {r["doc_id"] for r in res}
            if not (got_docs & set(exp_docs)):
                reasons.append(f"expected doc in {exp_docs}, got {sorted(got_docs)}")

        exp_kws = q.get("expected_keywords")
        if exp_kws and res:
            blob = " ".join(r["summary"] + " " + r["zh_text"] for r in res[:5])
            if not any(kw in blob for kw in exp_kws):
                reasons.append(f"none of expected_keywords {exp_kws} found in top-5")

        if "cross_layer_hits" in assertions:
            got_layers = {r["layer"] for r in res}
            need_layers = set(q.get("expected_layers_all", []))
            if not need_layers.issubset(got_layers):
                reasons.append(f"missing layers {need_layers - got_layers}")

        forb_docs = set(q.get("forbidden_doc_ids", []))
        if forb_docs:
            bad = [r["doc_id"] for r in res if r["doc_id"] in forb_docs]
            if bad:
                reasons.append(f"leaked forbidden_doc_ids: {bad}")

        forb_layers = set(q.get("forbidden_layers", []))
        if forb_layers:
            bad = [r["layer"] for r in res if r["layer"] in forb_layers]
            if bad:
                reasons.append(f"leaked forbidden_layers: {bad}")

        forb_chunks = set(q.get("forbidden_chunk_ids", []))
        if forb_chunks:
            bad = [r["chunk_id"] for r in res if r["chunk_id"] in forb_chunks]
            if bad:
                reasons.append(f"leaked forbidden_chunk_ids: {bad}")

        forb_know = set(q.get("forbidden_knowledge", []))
        if forb_know:
            bad = [r["setsuna_knowledge"] for r in res if r["setsuna_knowledge"] in forb_know]
            if bad:
                reasons.append(f"leaked forbidden_knowledge: {bad}")

        if "intimate_zh_masked" in assertions:
            int_hits = [r for r in res if r["safety_level"] == "intimate"]
            if not int_hits:
                reasons.append("no intimate chunk returned to verify masking")
            for ih in int_hits:
                if ih["zh_text"] != "":
                    reasons.append(f"{ih['chunk_id']} zh_text was NOT masked!")
                if "summary_present" in assertions and not ih["summary"].strip():
                    reasons.append(f"{ih['chunk_id']} summary is empty!")

        if "ja_text_nonempty" in assertions:
            if not res or not any(JA_KANA_RE.search(r.get("ja_text") or "") for r in res):
                reasons.append("ja_text missing or contains no Japanese kana")

        detail = f"hits={len(res)}, top={[r['chunk_id'] for r in res[:3]]}"

    elif mode == "song":
        res = kb.search_songs(
            query=q.get("search_keywords") or q["query"],
            layers=q.get("layers"),
            include_out_of_universe=bool(q.get("include_out_of_universe", False)),
            include_ja=bool(q.get("include_ja", False)),
            top_k=5,
        )
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        assertions = q.get("assertions", [])

        if "min_hits>=1" in assertions and len(res) < 1:
            reasons.append("expected >=1 song hit, got 0")
        exp_sids = q.get("expected_song_ids")
        if exp_sids and not ({r["song_id"] for r in res} & set(exp_sids)):
            reasons.append(f"expected song in {exp_sids}, got {[r['song_id'] for r in res]}")
        forb_sids = set(q.get("forbidden_song_ids", []))
        if forb_sids:
            bad = [r["song_id"] for r in res if r["song_id"] in forb_sids]
            if bad:
                reasons.append(f"leaked forbidden songs: {bad}")
        if "no_out_of_universe" in assertions:
            for r in res:
                if "out_of_universe" in r:
                    reasons.append(f"{r['song_id']} leaked out_of_universe field!")
        if "has_out_of_universe" in assertions:
            if not res or not any("out_of_universe" in r and r["out_of_universe"] for r in res):
                reasons.append("expected out_of_universe metadata in god-view")
        if "has_lyrics_ja" in assertions:
            if not res or not any(JA_KANA_RE.search(r.get("lyrics_ja") or "") for r in res):
                reasons.append("expected lyrics_ja in god-view")

        blob = json.dumps(res, ensure_ascii=False)
        for kw in q.get("expected_keywords", []):
            if kw not in blob:
                reasons.append(f"missing expected keyword '{kw}'")
        for fkw in q.get("forbidden_keywords", []):
            if fkw in blob:
                reasons.append(f"leaked forbidden keyword '{fkw}'")
        detail = f"songs={[r['song_id'] for r in res]}"

    elif mode == "chitchat":
        budget = int(q.get("token_budget", 450))
        lb_hits = kb.scan_lorebook(q["query"], layers=q.get("layers"), max_hops=1, token_budget=budget)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        used_chars = sum(len(x["title"]) + len(x["content"]) for x in lb_hits)
        if used_chars > budget and len(lb_hits) > 1:
            reasons.append(f"lorebook used {used_chars} > budget {budget}")
        if len(lb_hits) > 1:
            reasons.append(f"chitchat triggered {len(lb_hits)} lorebook entries (expected 0-1)")
        detail = f"expect_skip_rag=True, lorebook_hits={len(lb_hits)}, chars={used_chars}"

    elif mode == "style_sanitize":
        res = kb.sample_style_lines(
            emotion_tone=q.get("emotion_tone"),
            sanitized_only=bool(q.get("sanitized_only", True)),
            top_k=5,
        )
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        if not res:
            reasons.append("no style_lines returned")
        for r in res:
            if FORBIDDEN_HARUKI_RE.search(r["setsuna_reply_sanitized"]):
                reasons.append(f"{r['line_id']} leaked forbidden Haruki name")
            if "setsuna_reply" in r:
                reasons.append(f"{r['line_id']} leaked raw setsuna_reply under sanitized_only=True")
        detail = f"sampled={len(res)}, 0 haruki hits"

    elif mode == "style_sanitize_all":
        res = kb.sample_style_lines(emotion_tone=None, sanitized_only=True, top_k=10000)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        if not res:
            reasons.append("style_lines table is empty")
        bad_name = [r["line_id"] for r in res if FORBIDDEN_HARUKI_RE.search(r["setsuna_reply_sanitized"])]
        bad_len = [
            r["line_id"]
            for r in res
            if not (10 <= len(r["setsuna_reply_sanitized"]) <= 120)
        ]
        if bad_name:
            reasons.append(f"forbidden name hits: {bad_name[:5]}")
        if bad_len:
            reasons.append(f"length out of [10,120]: {bad_len[:5]}")
        detail = f"checked_all={len(res)}, bad_name={len(bad_name)}, bad_len={len(bad_len)}"

    elif mode == "neighbors":
        res = kb.get_neighbors(
            chunk_id=q["center_chunk_id"],
            window=int(q.get("window", 1)),
            include_ja=bool(q.get("include_ja", False)),
        )
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        if not res:
            reasons.append(f"center chunk {q['center_chunk_id']} not found")
        if "ja_text_nonempty" in q.get("assertions", []):
            if not any(JA_KANA_RE.search(r.get("ja_text") or "") for r in res):
                reasons.append("neighbors ja_text empty")
        detail = f"neighbors={[r['chunk_id'] for r in res]}"

    else:
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        reasons.append(f"unknown mode {mode!r}")
        detail = ""

    ok = len(reasons) == 0
    return ok, (detail if ok else "; ".join(reasons)), elapsed_ms


def main() -> None:
    parser = argparse.ArgumentParser(description="Run 44-question automated evaluation on wa2_kb.")
    parser.add_argument("--db", type=str, default=None, help="Path to SQLite DB (default dist/wa2_kb.sqlite)")
    parser.add_argument("--pilot-smoke", action="store_true", help="Evaluate cache/smoke_pilot.sqlite")
    parser.add_argument("--eval-set", type=str, default=str(REPO_ROOT / "eval" / "phase1_eval_set.json"))
    parser.add_argument("--report", type=str, default=str(REPO_ROOT / "eval" / "last_eval_report.md"))
    args = parser.parse_args()

    db_path = Path(
        args.db
        if args.db
        else (REPO_ROOT / "cache" / "smoke_pilot.sqlite" if args.pilot_smoke else REPO_ROOT / "dist" / "wa2_kb.sqlite")
    )
    eval_data = json.loads(Path(args.eval_set).read_text(encoding="utf-8"))
    questions = eval_data["questions"]
    assert len(questions) == 44, f"Expected 44 eval questions, got {len(questions)}"

    with WA2KnowledgeBase(db_path) as kb:
        stats = kb.get_stats()
        rows_out = []
        group_pass: dict[str, int] = defaultdict(int)
        group_total: dict[str, int] = defaultdict(int)
        latencies: list[float] = []

        for q in questions:
            ok, detail, ms = eval_question(q, kb, use_vector=True)
            group_total[q["group"]] += 1
            if ok:
                group_pass[q["group"]] += 1
            latencies.append(ms)
            rows_out.append((q["id"], q["group"], q["mode"], ok, round(ms, 2), detail))

        group_a = [q for q in questions if q["group"] == "A"]
        fts_pass = 0
        for q in group_a:
            ok_fts, _, _ = eval_question(q, kb, use_vector=False)
            if ok_fts:
                fts_pass += 1
        fts_rate = fts_pass / len(group_a) * 100.0

    total_pass = sum(group_pass.values())
    avg_ms = sum(latencies) / len(latencies)
    db_mb = stats["db_size_bytes"] / (1024 * 1024)
    ram_mb = stats["vector_memory_bytes"] / (1024 * 1024)

    gate_size = db_mb <= 50.0
    gate_ram = ram_mb <= 40.0
    gate_lat = avg_ms <= 300.0
    gate_b = group_pass["B"] == group_total["B"]
    gate_e = group_pass["E"] == group_total["E"]
    gate_fts = fts_rate >= 75.0
    overall_pass = all([total_pass == 44, gate_size, gate_ram, gate_lat, gate_b, gate_e, gate_fts])

    lines = [
        "# `wa2-kb` 44 题自动化回归评测报告 (`last_eval_report.md`)",
        "",
        f"- **评测数据库**：`{db_path}`（模式：`{stats['meta'].get('build_mode', 'unknown')}`，场景数：`{stats['meta'].get('scenes_count')}`）",
        f"- **最终判定**：**{'PASS' if overall_pass else 'FAIL'}**（总通过率 **`{total_pass} / 44`** = `{total_pass / 44 * 100:.1f}%`）",
        "",
        "## 1. 分组汇总与硬门禁",
        "",
        "| 分组 / 门禁项 | 结果 | 详情 |",
        "| :--- | :---: | :--- |",
    ]
    for g in ("A", "B", "C", "D", "E", "F"):
        p, t = group_pass[g], group_total[g]
        lines.append(f"| Group {g} — {eval_data['groups'][g]} | {'PASS' if p == t else 'FAIL'} | `{p} / {t}` ({p / t * 100:.1f}%) |")
    lines.extend(
        [
            f"| 纯 FTS5 降级回归（Group A，要求 ≥ 75%） | {'PASS' if gate_fts else 'FAIL'} | `{fts_pass} / {len(group_a)}` (`{fts_rate:.1f}%`) |",
            f"| 数据库体积（≤ 50 MB） | {'PASS' if gate_size else 'FAIL'} | `{db_mb:.3f} MB` |",
            f"| 向量内存增量（≤ 40 MB） | {'PASS' if gate_ram else 'FAIL'} | `{ram_mb:.3f} MB`（载入 `{stats['vector_load_ms']} ms`） |",
            f"| 平均单次检索耗时（≤ 300 ms） | {'PASS' if gate_lat else 'FAIL'} | `{avg_ms:.2f} ms`（单次全量余弦 `{stats['cosine_scan_ms']} ms`） |",
            "",
            "## 2. 逐题明细（44 题）",
            "",
            "| ID | 组 | 模式 | 状态 | 耗时(ms) | 明细 |",
            "| :---: | :---: | :--- | :---: | ---: | :--- |",
        ]
    )
    for qid, grp, mode, ok, ms, detail in rows_out:
        safe_d = detail.replace("|", "\\|")
        lines.append(f"| `{qid}` | {grp} | `{mode}` | {'PASS' if ok else 'FAIL'} | {ms:.2f} | {safe_d} |")

    report_path = Path(args.report)
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

    print(
        f"Eval done: {total_pass}/44 PASS | FTS5-only Group A: {fts_pass}/{len(group_a)} ({fts_rate:.1f}%) | "
        f"DB={db_mb:.3f}MB, RAM={ram_mb:.3f}MB, avg={avg_ms:.2f}ms | overall={'PASS' if overall_pass else 'FAIL'}"
    )
    if not overall_pass:
        sys.exit(1)


if __name__ == "__main__":
    main()
