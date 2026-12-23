#!/usr/bin/env python3
"""Build single-file read-only SQLite knowledge base for wa2-kb.

Zero C++ extensions: pure Python sqlite3 + FTS5 (unicode61) + offline jieba pre-segmentation.
Builds all 8 required tables (+ songs_fts):
  1. docs
  2. lorebook_entries
  3. scenes
  4. scenes_fts
  5. style_lines
  6. canon_anchors
  7. songs (+ songs_fts)
  8. kb_meta

Supports --pilot-smoke (writes cache/smoke_pilot.sqlite without touching dist/wa2_kb.sqlite).
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import re
import sqlite3
import sys
from pathlib import Path
from typing import Any

import numpy as np
import yaml

try:
    import jieba  # type: ignore

    HAS_JIEBA = True
except ImportError:
    HAS_JIEBA = False

REPO_ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = REPO_ROOT / "cache"
DIST_DIR = REPO_ROOT / "dist"


def segment_zh(text: str) -> str:
    """Offline Chinese segmentation for SQLite FTS5 unicode61."""
    text = (text or "").strip()
    if not text:
        return ""
    if HAS_JIEBA:
        tokens = [t.strip() for t in jieba.cut_for_search(text) if t.strip()]
        return " ".join(tokens)
    # Fallback CJK unigram + bigram + alnum word tokenizer if jieba is absent
    parts: list[str] = []
    for m in re.finditer(r"[A-Za-z0-9_]+|[\u4e00-\u9fff]+", text):
        chunk = m.group(0)
        if re.match(r"^[A-Za-z0-9_]+$", chunk):
            parts.append(chunk)
        else:
            parts.append(chunk)
            if len(chunk) > 1:
                parts.extend(chunk[i : i + 2] for i in range(len(chunk) - 1))
            parts.extend(list(chunk))
    return " ".join(parts)


def load_config() -> dict[str, Any]:
    with (REPO_ROOT / "config.yaml").open("r", encoding="utf-8") as f:
        return yaml.safe_load(f)


def load_jsonl(path: Path) -> list[dict[str, Any]]:
    with path.open("r", encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


SCHEMA_SQL = """
PRAGMA journal_mode = OFF;
PRAGMA synchronous = OFF;
PRAGMA temp_store = MEMORY;

CREATE TABLE docs (
    doc_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    layer TEXT NOT NULL,
    source_type TEXT NOT NULL,
    timeline_block TEXT NOT NULL,
    tier TEXT NOT NULL,
    has_ja INTEGER NOT NULL,
    scene_count INTEGER NOT NULL,
    char_count INTEGER NOT NULL
);

CREATE TABLE lorebook_entries (
    entry_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    layer TEXT NOT NULL,
    primary_keys_json TEXT NOT NULL,
    aliases_json TEXT NOT NULL,
    priority INTEGER NOT NULL,
    sticky_turns INTEGER NOT NULL,
    prevent_further_recursion INTEGER NOT NULL,
    content TEXT NOT NULL
);

CREATE TABLE scenes (
    chunk_id TEXT PRIMARY KEY,
    scene_id TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    prev_chunk_id TEXT,
    next_chunk_id TEXT,
    layer TEXT NOT NULL,
    setsuna_knowledge TEXT NOT NULL,
    timeline_order INTEGER NOT NULL,
    date_label TEXT NOT NULL,
    location TEXT NOT NULL,
    pov_character TEXT NOT NULL,
    characters_json TEXT NOT NULL,
    key_entities_json TEXT NOT NULL,
    emotion_tone TEXT NOT NULL,
    safety_level TEXT NOT NULL,
    summary TEXT NOT NULL,
    zh_text TEXT NOT NULL,
    ja_text TEXT NOT NULL,
    translator_notes_json TEXT NOT NULL,
    embedding_f16 BLOB NOT NULL,
    FOREIGN KEY (doc_id) REFERENCES docs(doc_id)
);

CREATE VIRTUAL TABLE scenes_fts USING fts5(
    chunk_id UNINDEXED,
    summary_seg,
    entities_seg,
    zh_text_seg,
    tokenize='unicode61'
);

CREATE TABLE style_lines (
    line_id TEXT PRIMARY KEY,
    chunk_id TEXT NOT NULL,
    context_prompt TEXT NOT NULL,
    setsuna_reply TEXT NOT NULL,
    setsuna_reply_sanitized TEXT NOT NULL,
    emotion_tone TEXT NOT NULL,
    topic_tag TEXT NOT NULL,
    has_haruki_name INTEGER NOT NULL,
    embedding_f16 BLOB NOT NULL,
    FOREIGN KEY (chunk_id) REFERENCES scenes(chunk_id)
);

CREATE TABLE canon_anchors (
    anchor_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    char_count INTEGER NOT NULL
);

CREATE TABLE songs (
    song_id TEXT PRIMARY KEY,
    layer TEXT NOT NULL,
    title_ja TEXT NOT NULL,
    title_zh TEXT NOT NULL,
    aliases_json TEXT NOT NULL,
    in_universe_json TEXT NOT NULL,
    out_of_universe_json TEXT NOT NULL,
    lyrics_zh TEXT NOT NULL,
    lyrics_ja TEXT NOT NULL
);

CREATE VIRTUAL TABLE songs_fts USING fts5(
    song_id UNINDEXED,
    title_seg,
    aliases_seg,
    lyrics_zh_seg,
    tokenize='unicode61'
);

CREATE TABLE kb_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE INDEX idx_scenes_layer_know ON scenes(layer, setsuna_knowledge);
CREATE INDEX idx_scenes_doc ON scenes(doc_id, timeline_order);
CREATE INDEX idx_scenes_safety ON scenes(safety_level);
CREATE INDEX idx_lorebook_layer_prio ON lorebook_entries(layer, priority DESC);
CREATE INDEX idx_style_emotion ON style_lines(emotion_tone);
CREATE INDEX idx_songs_layer ON songs(layer);
"""


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser(description="Build single-file wa2_kb SQLite database.")
    parser.add_argument(
        "--pilot-smoke",
        action="store_true",
        help="Build cache/smoke_pilot.sqlite from pilot_30_* + 04a/04b + 30 songs + mock embeddings",
    )
    args = parser.parse_args()

    cfg = load_config()
    raw_dir = Path(cfg["raw_unpacked_dir"])
    manifest = yaml.safe_load((raw_dir / "manifest.yaml").read_text(encoding="utf-8"))

    if args.pilot_smoke:
        ann_path = CACHE_DIR / "pilot_30_annotated.jsonl"
        style_path = CACHE_DIR / "pilot_30_style_lines.jsonl"
        emb_path = CACHE_DIR / "smoke_pilot_embeddings.npz"
        out_db = CACHE_DIR / "smoke_pilot.sqlite"
        out_sha = None
    else:
        ann_path = CACHE_DIR / "03_annotated.jsonl"
        style_path = CACHE_DIR / "04_style_lines.jsonl"
        emb_path = CACHE_DIR / "05_embeddings.npz"
        DIST_DIR.mkdir(parents=True, exist_ok=True)
        out_db = DIST_DIR / "wa2_kb.sqlite"
        out_sha = DIST_DIR / "wa2_kb.sha256"

    chunks_path = CACHE_DIR / "02_chunks.jsonl"
    anchors_path = CACHE_DIR / "04a_canon_anchors.yaml"
    lorebook_path = CACHE_DIR / "04b_lorebook.yaml"
    songs_index_path = raw_dir / "songs" / "songs_index.yaml"

    for req in (chunks_path, ann_path, style_path, anchors_path, lorebook_path, emb_path, songs_index_path):
        if not req.exists():
            sys.exit(f"Missing required input: {req}")

    # Load all sources
    raw_chunks = {c["chunk_id"]: c for c in load_jsonl(chunks_path)}
    annotated = load_jsonl(ann_path)
    styles = load_jsonl(style_path)
    anchors_doc = yaml.safe_load(anchors_path.read_text(encoding="utf-8"))
    lorebook_doc = yaml.safe_load(lorebook_path.read_text(encoding="utf-8"))
    lorebook_entries = lorebook_doc["entries"]
    songs_index = yaml.safe_load(songs_index_path.read_text(encoding="utf-8"))

    emb = np.load(emb_path, allow_pickle=False)
    emb_model = str(emb["model_name"])
    emb_dim = int(emb["dim"])
    scene_vec_map = {
        str(cid): vec.astype(np.float16).tobytes()
        for cid, vec in zip(emb["scene_ids"], emb["scene_vectors"])
    }
    style_vec_map = {
        str(lid): vec.astype(np.float16).tobytes()
        for lid, vec in zip(emb["style_ids"], emb["style_vectors"])
    }

    if out_db.exists():
        out_db.unlink()

    con = sqlite3.connect(str(out_db))
    try:
        con.executescript(SCHEMA_SQL)

        # 1. docs
        con.executemany(
            """
            INSERT INTO docs (doc_id, title, layer, source_type, timeline_block, tier, has_ja, scene_count, char_count)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    d["doc_id"],
                    d["title"],
                    d["layer"],
                    d["source_type"],
                    d["timeline_block"],
                    d["tier"],
                    1 if d.get("has_ja") else 0,
                    int(d["scene_count"]),
                    int(d["char_count"]),
                )
                for d in manifest["documents"]
            ],
        )

        # 2. lorebook_entries
        con.executemany(
            """
            INSERT INTO lorebook_entries (
                entry_id, title, category, layer, primary_keys_json, aliases_json,
                priority, sticky_turns, prevent_further_recursion, content
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    e["entry_id"],
                    e["title"],
                    e["category"],
                    e["layer"],
                    json.dumps(e["primary_keys"], ensure_ascii=False),
                    json.dumps(e["aliases"], ensure_ascii=False),
                    int(e["priority"]),
                    int(e["sticky_turns"]),
                    1 if e["prevent_further_recursion"] else 0,
                    e["content"],
                )
                for e in lorebook_entries
            ],
        )

        # 3 & 4. scenes + scenes_fts
        scene_rows = []
        fts_rows = []
        total_zh_chars = 0
        # Preserve deterministic global order based on 02_chunks.jsonl order
        order_map = {cid: idx for idx, cid in enumerate(raw_chunks.keys(), 1)}
        annotated_sorted = sorted(annotated, key=lambda r: order_map[r["chunk_id"]])

        for rec in annotated_sorted:
            cid = rec["chunk_id"]
            ch = raw_chunks[cid]
            vec_blob = scene_vec_map[cid]
            zh_text = ch["zh_text"]
            ja_text = ch.get("ja_text") or ""
            total_zh_chars += ch["char_count_zh"]
            # Hard lock intimate
            safety = "intimate" if ch["safety_level"] == "intimate" else rec["safety_level"]

            scene_rows.append(
                (
                    cid,
                    ch["scene_id"],
                    ch["doc_id"],
                    ch.get("prev_chunk_id"),
                    ch.get("next_chunk_id"),
                    ch["layer"],
                    rec["setsuna_knowledge"],
                    order_map[cid],
                    rec.get("date_label") or "",
                    rec.get("location") or "",
                    rec["pov_character"],
                    json.dumps(rec["characters_present"], ensure_ascii=False),
                    json.dumps(rec["key_entities"], ensure_ascii=False),
                    rec["emotion_tone"],
                    safety,
                    rec["summary"],
                    zh_text,
                    ja_text,
                    json.dumps(ch.get("translator_notes") or [], ensure_ascii=False),
                    vec_blob,
                )
            )
            entities_text = " ".join(rec["characters_present"] + rec["key_entities"] + [rec.get("location") or ""])
            fts_rows.append(
                (
                    cid,
                    segment_zh(rec["summary"]),
                    segment_zh(entities_text),
                    segment_zh(zh_text),
                )
            )

        con.executemany(
            """
            INSERT INTO scenes (
                chunk_id, scene_id, doc_id, prev_chunk_id, next_chunk_id, layer,
                setsuna_knowledge, timeline_order, date_label, location, pov_character,
                characters_json, key_entities_json, emotion_tone, safety_level,
                summary, zh_text, ja_text, translator_notes_json, embedding_f16
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            scene_rows,
        )
        con.executemany(
            "INSERT INTO scenes_fts (chunk_id, summary_seg, entities_seg, zh_text_seg) VALUES (?, ?, ?, ?)",
            fts_rows,
        )

        # 5. style_lines
        style_rows = []
        for idx, st in enumerate(styles, 1):
            lid = f"sl_{idx:05d}"
            style_rows.append(
                (
                    lid,
                    st["chunk_id"],
                    st["context_prompt"],
                    st["setsuna_reply"],
                    st["setsuna_reply_sanitized"],
                    st["emotion_tone"],
                    st["topic_tag"],
                    1 if st.get("has_haruki_name") else 0,
                    style_vec_map[lid],
                )
            )
        con.executemany(
            """
            INSERT INTO style_lines (
                line_id, chunk_id, context_prompt, setsuna_reply, setsuna_reply_sanitized,
                emotion_tone, topic_tag, has_haruki_name, embedding_f16
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            style_rows,
        )

        # 6. canon_anchors
        anchor_body = anchors_doc["canon_timeline_anchors"].strip()
        anchor_chars = len(re.sub(r"\s+", "", anchor_body))
        con.execute(
            "INSERT INTO canon_anchors (anchor_id, title, content, char_count) VALUES (?, ?, ?, ?)",
            ("canon_l1_setsuna_timeline", anchors_doc.get("title", "canon_timeline_anchors"), anchor_body, anchor_chars),
        )

        # 7. songs (+ songs_fts)
        song_rows = []
        song_fts_rows = []
        for entry in songs_index["songs"]:
            song_data = json.loads((raw_dir / entry["file"]).read_text(encoding="utf-8"))
            sid = song_data["song_id"]
            in_u = song_data.get("in_universe") or {}
            out_u = song_data.get("out_of_universe") or {}
            title_ja = in_u.get("title_ja") or entry.get("title_ja") or ""
            title_zh = in_u.get("title_zh") or entry.get("title_zh") or ""
            aliases = in_u.get("aliases") or []
            lyrics_zh = "\n".join(song_data.get("lyrics_zh") or [])
            lyrics_ja = "\n".join(song_data.get("lyrics_ja") or [])

            song_rows.append(
                (
                    sid,
                    song_data["layer"],
                    title_ja,
                    title_zh,
                    json.dumps(aliases, ensure_ascii=False),
                    json.dumps(in_u, ensure_ascii=False),
                    json.dumps(out_u, ensure_ascii=False),
                    lyrics_zh,
                    lyrics_ja,
                )
            )
            song_fts_rows.append(
                (
                    sid,
                    segment_zh(f"{title_ja} {title_zh}"),
                    segment_zh(" ".join(aliases)),
                    segment_zh(lyrics_zh),
                )
            )
        con.executemany(
            """
            INSERT INTO songs (
                song_id, layer, title_ja, title_zh, aliases_json,
                in_universe_json, out_of_universe_json, lyrics_zh, lyrics_ja
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            song_rows,
        )
        con.executemany(
            "INSERT INTO songs_fts (song_id, title_seg, aliases_seg, lyrics_zh_seg) VALUES (?, ?, ?, ?)",
            song_fts_rows,
        )

        # 8. kb_meta
        meta_items = {
            "schema_version": "1.0",
            "build_mode": "pilot_smoke" if args.pilot_smoke else "full",
            "built_at_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
            "embedding_model": emb_model,
            "embedding_dim": str(emb_dim),
            "tokenizer": "jieba.cut_for_search" if HAS_JIEBA else "cjk_bigram_fallback",
            "docs_count": str(len(manifest["documents"])),
            "lorebook_count": str(len(lorebook_entries)),
            "scenes_count": str(len(scene_rows)),
            "style_lines_count": str(len(style_rows)),
            "songs_count": str(len(song_rows)),
            "canon_anchors_count": "1",
            "total_zh_chars": str(total_zh_chars),
        }
        con.executemany("INSERT INTO kb_meta (key, value) VALUES (?, ?)", list(meta_items.items()))

        con.commit()
        con.execute("VACUUM")
        con.execute("ANALYZE")
    finally:
        con.close()

    size_bytes = out_db.stat().st_size
    if out_sha is not None:
        digest = sha256_file(out_db)
        out_sha.write_text(f"{digest}  {out_db.name}\n", encoding="utf-8")
        print(f"OK: built {out_db} ({size_bytes / (1024 * 1024):.2f} MB), sha256={digest[:16]}...")
    else:
        print(
            f"OK: built {out_db} ({size_bytes / 1024:.1f} KB) | "
            f"docs={len(manifest['documents'])}, lorebook={len(lorebook_entries)}, "
            f"scenes={len(scene_rows)}, style_lines={len(style_rows)}, songs={len(song_rows)}, "
            f"tokenizer={meta_items['tokenizer']}"
        )


if __name__ == "__main__":
    main()
