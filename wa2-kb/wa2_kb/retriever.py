"""Generic read-only SQLite + FTS5 + in-memory vector retriever for wa2-kb.

Zero coupling to any downstream persona/chat runtime: every layer, knowledge,
safety mask, and out-of-universe filter is passed explicitly by the caller.
"""

from __future__ import annotations

import json
import re
import sqlite3
import time
from pathlib import Path
from typing import Any, Sequence

import numpy as np

try:
    import jieba  # type: ignore

    HAS_JIEBA = True
except ImportError:
    HAS_JIEBA = False


def tokenize_query(text: str) -> list[str]:
    """Segment Chinese/English query into clean FTS5 tokens."""
    text = (text or "").strip()
    if not text:
        return []
    raw_tokens: list[str] = []
    if HAS_JIEBA:
        for tok in jieba.cut_for_search(text):
            cleaned = re.sub(r"[^\w\u4e00-\u9fff]+", "", tok).strip()
            if cleaned:
                raw_tokens.append(cleaned)
    else:
        for m in re.finditer(r"[A-Za-z0-9_]+|[\u4e00-\u9fff]+", text):
            chunk = m.group(0)
            raw_tokens.append(chunk)
            if not re.match(r"^[A-Za-z0-9_]+$", chunk) and len(chunk) > 1:
                raw_tokens.extend(chunk[i : i + 2] for i in range(len(chunk) - 1))
    # Deduplicate preserving order
    seen: set[str] = set()
    out: list[str] = []
    for t in raw_tokens:
        low = t.lower()
        if low not in seen:
            seen.add(low)
            out.append(t)
    return out


def build_fts_match_expr(tokens: Sequence[str]) -> str:
    """Build a safe SQLite FTS5 OR expression from sanitized tokens."""
    quoted = []
    for t in tokens:
        safe = t.replace('"', "").strip()
        if safe:
            quoted.append(f'"{safe}"')
    return " OR ".join(quoted)


def _normalize_vec(vec: Sequence[float] | np.ndarray) -> np.ndarray:
    arr = np.asarray(vec, dtype=np.float32).reshape(-1)
    norm = float(np.linalg.norm(arr))
    if norm > 1e-12:
        arr = arr / norm
    return arr


class WA2KnowledgeBase:
    """Read-only SQLite + FTS5 + in-memory float32 cosine retriever for wa2-kb."""

    def __init__(self, db_path: str | Path) -> None:
        self.db_path = Path(db_path).resolve()
        if not self.db_path.exists():
            raise FileNotFoundError(f"SQLite knowledge base not found: {self.db_path}")

        uri = f"file:{self.db_path.as_posix()}?mode=ro"
        self._conn = sqlite3.connect(uri, uri=True, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row

        # Load kb_meta
        self.meta: dict[str, str] = {
            row["key"]: row["value"]
            for row in self._conn.execute("SELECT key, value FROM kb_meta").fetchall()
        }
        self.embedding_dim = int(self.meta.get("embedding_dim", "1024"))

        # Unpack scene & style float16 vectors into memory (float32 normalized)
        t0 = time.perf_counter()
        self._scene_ids: list[str] = []
        self._scene_id_to_idx: dict[str, int] = {}
        self._scene_matrix: np.ndarray = np.zeros((0, self.embedding_dim), dtype=np.float32)

        self._style_ids: list[str] = []
        self._style_id_to_idx: dict[str, int] = {}
        self._style_matrix: np.ndarray = np.zeros((0, self.embedding_dim), dtype=np.float32)

        self._load_vectors()
        self.vector_load_ms = (time.perf_counter() - t0) * 1000.0

        # Preload lorebook entries (small table, ~60 rows) for fast 0-SQL-overhead scanning
        self._lorebook: list[dict[str, Any]] = self._load_lorebook()

    def close(self) -> None:
        self._conn.close()

    def __enter__(self) -> "WA2KnowledgeBase":
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.close()

    def _load_vectors(self) -> None:
        scene_rows = self._conn.execute(
            "SELECT chunk_id, embedding_f16 FROM scenes ORDER BY timeline_order ASC"
        ).fetchall()
        if scene_rows:
            vecs = []
            for idx, row in enumerate(scene_rows):
                cid = row["chunk_id"]
                self._scene_ids.append(cid)
                self._scene_id_to_idx[cid] = idx
                v = np.frombuffer(row["embedding_f16"], dtype=np.float16).astype(np.float32)
                vecs.append(v)
            mat = np.stack(vecs, axis=0)
            norms = np.linalg.norm(mat, axis=1, keepdims=True)
            self._scene_matrix = mat / np.where(norms < 1e-12, 1.0, norms)

        style_rows = self._conn.execute(
            "SELECT line_id, embedding_f16 FROM style_lines ORDER BY line_id ASC"
        ).fetchall()
        if style_rows:
            vecs = []
            for idx, row in enumerate(style_rows):
                lid = row["line_id"]
                self._style_ids.append(lid)
                self._style_id_to_idx[lid] = idx
                v = np.frombuffer(row["embedding_f16"], dtype=np.float16).astype(np.float32)
                vecs.append(v)
            mat = np.stack(vecs, axis=0)
            norms = np.linalg.norm(mat, axis=1, keepdims=True)
            self._style_matrix = mat / np.where(norms < 1e-12, 1.0, norms)

    def _load_lorebook(self) -> list[dict[str, Any]]:
        rows = self._conn.execute(
            """
            SELECT entry_id, title, category, layer, primary_keys_json, aliases_json,
                   priority, sticky_turns, prevent_further_recursion, content
            FROM lorebook_entries
            ORDER BY priority DESC, entry_id ASC
            """
        ).fetchall()
        out: list[dict[str, Any]] = []
        for r in rows:
            pkeys = json.loads(r["primary_keys_json"])
            aliases = json.loads(r["aliases_json"])
            out.append(
                {
                    "entry_id": r["entry_id"],
                    "title": r["title"],
                    "category": r["category"],
                    "layer": r["layer"],
                    "primary_keys": pkeys,
                    "aliases": aliases,
                    "all_keys": [k for k in (pkeys + aliases) if k],
                    "priority": int(r["priority"]),
                    "sticky_turns": int(r["sticky_turns"]),
                    "prevent_further_recursion": bool(r["prevent_further_recursion"]),
                    "content": r["content"],
                }
            )
        return out

    @property
    def vector_memory_bytes(self) -> int:
        return int(self._scene_matrix.nbytes + self._style_matrix.nbytes)

    def get_stats(self) -> dict[str, Any]:
        bench_ms = 0.0
        if len(self._scene_matrix) > 0:
            q = np.ones(self.embedding_dim, dtype=np.float32)
            q /= float(np.linalg.norm(q))
            t0 = time.perf_counter()
            _ = self._scene_matrix @ q
            bench_ms = (time.perf_counter() - t0) * 1000.0
        return {
            "db_path": str(self.db_path),
            "db_size_bytes": self.db_path.stat().st_size,
            "vector_memory_bytes": self.vector_memory_bytes,
            "vector_load_ms": round(self.vector_load_ms, 2),
            "cosine_scan_ms": round(bench_ms, 3),
            "scene_vectors_shape": list(self._scene_matrix.shape),
            "style_vectors_shape": list(self._style_matrix.shape),
            "meta": dict(self.meta),
        }

    def get_canon_anchors(self) -> list[dict[str, Any]]:
        rows = self._conn.execute(
            "SELECT anchor_id, title, content, char_count FROM canon_anchors"
        ).fetchall()
        return [dict(r) for r in rows]

    # ------------------------------------------------------------------
    # 1. Lorebook scanner with bounded 1-hop recursion
    # ------------------------------------------------------------------
    def scan_lorebook(
        self,
        recent_messages: str | Sequence[str],
        layers: Sequence[str] | None = None,
        max_hops: int = 1,
        token_budget: int = 450,
    ) -> list[dict[str, Any]]:
        if isinstance(recent_messages, str):
            base_text = recent_messages
        else:
            base_text = "\n".join(m for m in recent_messages if m)
        if not base_text.strip():
            return []

        allowed_layers = set(layers) if layers is not None else None
        candidates = [
            e for e in self._lorebook if allowed_layers is None or e["layer"] in allowed_layers
        ]

        def match_text(text: str, entry: dict[str, Any]) -> list[str]:
            text_low = text.lower()
            hits = []
            for k in entry["all_keys"]:
                if k.lower() in text_low:
                    hits.append(k)
            return hits

        matched: dict[str, dict[str, Any]] = {}
        frontier: list[dict[str, Any]] = []

        # Hop 0: match against recent_messages
        for e in candidates:
            hits = match_text(base_text, e)
            if hits:
                item = {**e, "matched_keys": hits, "hop": 0}
                matched[e["entry_id"]] = item
                if not e["prevent_further_recursion"]:
                    frontier.append(item)

        # Hop 1..max_hops: bounded recursion
        for hop in range(1, max(0, max_hops) + 1):
            if not frontier:
                break
            hop_corpus = "\n".join(x["content"] for x in frontier)
            next_frontier: list[dict[str, Any]] = []
            for e in candidates:
                if e["entry_id"] in matched:
                    continue
                hits = match_text(hop_corpus, e)
                if hits:
                    item = {**e, "matched_keys": hits, "hop": hop}
                    matched[e["entry_id"]] = item
                    if not e["prevent_further_recursion"]:
                        next_frontier.append(item)
            frontier = next_frontier

        # Sort by priority DESC, hop ASC, entry_id ASC and enforce token_budget
        ordered = sorted(
            matched.values(),
            key=lambda x: (-x["priority"], x["hop"], x["entry_id"]),
        )
        selected: list[dict[str, Any]] = []
        used_tokens = 0
        for item in ordered:
            cost = len(item["title"]) + len(item["content"])
            if used_tokens + cost > token_budget and selected:
                continue
            used_tokens += cost
            selected.append(
                {
                    "entry_id": item["entry_id"],
                    "title": item["title"],
                    "category": item["category"],
                    "layer": item["layer"],
                    "priority": item["priority"],
                    "sticky_turns": item["sticky_turns"],
                    "hop": item["hop"],
                    "matched_keys": item["matched_keys"],
                    "content": item["content"],
                }
            )
            if used_tokens >= token_budget:
                break
        return selected

    # ------------------------------------------------------------------
    # 2. Scene hybrid search (Hard SQL WHERE -> FTS5 + Vector -> RRF)
    # ------------------------------------------------------------------
    def search_scenes(
        self,
        keywords: str | Sequence[str],
        query_vector: Sequence[float] | np.ndarray | None = None,
        layers: Sequence[str] | None = None,
        knowledge_in: Sequence[str] | None = None,
        mask_intimate_text: bool = False,
        include_ja: bool = False,
        top_k: int = 12,
    ) -> list[dict[str, Any]]:
        if isinstance(keywords, str):
            kw_str = keywords.strip()
        else:
            kw_str = " ".join(k.strip() for k in keywords if k and k.strip())

        where_clauses: list[str] = []
        params: list[Any] = []
        if layers is not None:
            layer_list = list(layers)
            if not layer_list:
                return []
            placeholders = ",".join("?" for _ in layer_list)
            where_clauses.append(f"s.layer IN ({placeholders})")
            params.extend(layer_list)
        if knowledge_in is not None:
            know_list = list(knowledge_in)
            if not know_list:
                return []
            placeholders = ",".join("?" for _ in know_list)
            where_clauses.append(f"s.setsuna_knowledge IN ({placeholders})")
            params.extend(know_list)

        where_sql = ("WHERE " + " AND ".join(where_clauses)) if where_clauses else ""

        # Step A: Hard pre-filtered FTS5 Top 15
        fts_ranks: dict[str, int] = {}
        tokens = tokenize_query(kw_str)
        match_expr = build_fts_match_expr(tokens)
        if match_expr:
            fts_sql = f"""
                SELECT s.chunk_id, bm25(scenes_fts, 3.0, 2.0, 1.0) AS score
                FROM scenes_fts
                JOIN scenes s ON s.chunk_id = scenes_fts.chunk_id
                {where_sql}
                {"AND" if where_sql else "WHERE"} scenes_fts MATCH ?
                ORDER BY score ASC
                LIMIT 15
            """
            rows = self._conn.execute(fts_sql, [*params, match_expr]).fetchall()
            for rank, r in enumerate(rows, 1):
                fts_ranks[r["chunk_id"]] = rank

        # Step B: Hard pre-filtered in-memory vector cosine Top 15 (optional)
        vec_ranks: dict[str, int] = {}
        if query_vector is not None and len(self._scene_matrix) > 0:
            eligible_rows = self._conn.execute(
                f"SELECT s.chunk_id FROM scenes s {where_sql}", params
            ).fetchall()
            eligible_indices = [
                self._scene_id_to_idx[r["chunk_id"]]
                for r in eligible_rows
                if r["chunk_id"] in self._scene_id_to_idx
            ]
            if eligible_indices:
                q_vec = _normalize_vec(query_vector)
                sub_mat = self._scene_matrix[eligible_indices]
                sims = sub_mat @ q_vec
                k_vec = min(15, len(eligible_indices))
                top_local = np.argsort(-sims)[:k_vec]
                for rank, local_pos in enumerate(top_local, 1):
                    cid = self._scene_ids[eligible_indices[int(local_pos)]]
                    vec_ranks[cid] = rank

        # Step C: RRF Fusion
        candidate_ids = set(fts_ranks.keys()) | set(vec_ranks.keys())
        if not candidate_ids:
            return []

        rrf_scores: dict[str, float] = {}
        for cid in candidate_ids:
            s = 0.0
            if cid in fts_ranks:
                s += 1.0 / (60.0 + fts_ranks[cid])
            if cid in vec_ranks:
                s += 1.0 / (60.0 + vec_ranks[cid])
            rrf_scores[cid] = s

        top_ids = sorted(candidate_ids, key=lambda c: (-rrf_scores[c], c))[:top_k]
        placeholders = ",".join("?" for _ in top_ids)
        rows = self._conn.execute(
            f"""
            SELECT chunk_id, scene_id, doc_id, prev_chunk_id, next_chunk_id, layer,
                   setsuna_knowledge, timeline_order, date_label, location, pov_character,
                   characters_json, key_entities_json, emotion_tone, safety_level,
                   summary, zh_text, ja_text, translator_notes_json
            FROM scenes
            WHERE chunk_id IN ({placeholders})
            """,
            top_ids,
        ).fetchall()
        row_map = {r["chunk_id"]: r for r in rows}

        results: list[dict[str, Any]] = []
        for cid in top_ids:
            r = row_map[cid]
            results.append(
                self._format_scene_row(
                    r,
                    mask_intimate_text=mask_intimate_text,
                    include_ja=include_ja,
                    rrf_score=round(rrf_scores[cid], 6),
                    fts_rank=fts_ranks.get(cid),
                    vec_rank=vec_ranks.get(cid),
                )
            )
        return results

    def _format_scene_row(
        self,
        r: sqlite3.Row,
        mask_intimate_text: bool,
        include_ja: bool,
        rrf_score: float | None = None,
        fts_rank: int | None = None,
        vec_rank: int | None = None,
    ) -> dict[str, Any]:
        is_intimate = r["safety_level"] == "intimate"
        zh_text = "" if (mask_intimate_text and is_intimate) else r["zh_text"]
        ja_text = "" if ((mask_intimate_text and is_intimate) or not include_ja) else r["ja_text"]
        item: dict[str, Any] = {
            "chunk_id": r["chunk_id"],
            "scene_id": r["scene_id"],
            "doc_id": r["doc_id"],
            "prev_chunk_id": r["prev_chunk_id"],
            "next_chunk_id": r["next_chunk_id"],
            "layer": r["layer"],
            "setsuna_knowledge": r["setsuna_knowledge"],
            "timeline_order": int(r["timeline_order"]),
            "date_label": r["date_label"],
            "location": r["location"],
            "pov_character": r["pov_character"],
            "characters_present": json.loads(r["characters_json"]),
            "key_entities": json.loads(r["key_entities_json"]),
            "emotion_tone": r["emotion_tone"],
            "safety_level": r["safety_level"],
            "summary": r["summary"],
            "zh_text": zh_text,
        }
        if include_ja:
            item["ja_text"] = ja_text
        if rrf_score is not None:
            item["rrf_score"] = rrf_score
            item["fts_rank"] = fts_rank
            item["vec_rank"] = vec_rank
        return item

    # ------------------------------------------------------------------
    # 3. Neighbor chain expansion (prev_chunk_id / next_chunk_id)
    # ------------------------------------------------------------------
    def get_neighbors(
        self,
        chunk_id: str,
        window: int = 1,
        include_ja: bool = False,
        mask_intimate_text: bool = False,
    ) -> list[dict[str, Any]]:
        def fetch_one(cid: str | None) -> sqlite3.Row | None:
            if not cid:
                return None
            return self._conn.execute(
                """
                SELECT chunk_id, scene_id, doc_id, prev_chunk_id, next_chunk_id, layer,
                       setsuna_knowledge, timeline_order, date_label, location, pov_character,
                       characters_json, key_entities_json, emotion_tone, safety_level,
                       summary, zh_text, ja_text, translator_notes_json
                FROM scenes WHERE chunk_id = ?
                """,
                (cid,),
            ).fetchone()

        center = fetch_one(chunk_id)
        if center is None:
            return []

        prev_rows: list[sqlite3.Row] = []
        cur = center["prev_chunk_id"]
        for _ in range(max(0, window)):
            row = fetch_one(cur)
            if row is None:
                break
            prev_rows.append(row)
            cur = row["prev_chunk_id"]
        prev_rows.reverse()

        next_rows: list[sqlite3.Row] = []
        cur = center["next_chunk_id"]
        for _ in range(max(0, window)):
            row = fetch_one(cur)
            if row is None:
                break
            next_rows.append(row)
            cur = row["next_chunk_id"]

        return [
            self._format_scene_row(r, mask_intimate_text=mask_intimate_text, include_ja=include_ja)
            for r in (prev_rows + [center] + next_rows)
        ]

    # ------------------------------------------------------------------
    # 4. Songs search (hard L1/L3 isolation & out_of_universe stripping)
    # ------------------------------------------------------------------
    def search_songs(
        self,
        query: str,
        layers: Sequence[str] | None = None,
        include_out_of_universe: bool = False,
        include_ja: bool = False,
        top_k: int = 5,
    ) -> list[dict[str, Any]]:
        q = (query or "").strip()
        if not q:
            return []

        where_clauses: list[str] = []
        params: list[Any] = []
        if layers is not None:
            layer_list = list(layers)
            if not layer_list:
                return []
            placeholders = ",".join("?" for _ in layer_list)
            where_clauses.append(f"layer IN ({placeholders})")
            params.extend(layer_list)
        where_sql = ("WHERE " + " AND ".join(where_clauses)) if where_clauses else ""

        # Exact/substring check across allowed songs first (high precision for titles/aliases)
        all_rows = self._conn.execute(
            f"""
            SELECT song_id, layer, title_ja, title_zh, aliases_json,
                   in_universe_json, out_of_universe_json, lyrics_zh, lyrics_ja
            FROM songs {where_sql}
            """,
            params,
        ).fetchall()

        scores: dict[str, float] = {}
        row_map = {r["song_id"]: r for r in all_rows}
        q_low = q.lower()
        for r in all_rows:
            sid = r["song_id"]
            aliases = json.loads(r["aliases_json"])
            title_hits = [r["title_ja"], r["title_zh"], *aliases]
            for name in title_hits:
                nl = (name or "").lower()
                if not nl:
                    continue
                if nl == q_low:
                    scores[sid] = max(scores.get(sid, 0.0), 100.0)
                elif nl in q_low or q_low in nl:
                    scores[sid] = max(scores.get(sid, 0.0), 50.0)

        # FTS5 search on titles, aliases, and lyrics_zh
        tokens = tokenize_query(q)
        match_expr = build_fts_match_expr(tokens)
        if match_expr:
            fts_sql = f"""
                SELECT s.song_id, bm25(songs_fts, 4.0, 3.0, 1.0) AS rank_score
                FROM songs_fts
                JOIN songs s ON s.song_id = songs_fts.song_id
                {"WHERE s." + " AND s.".join(where_clauses) if where_clauses else ""}
                {"AND" if where_clauses else "WHERE"} songs_fts MATCH ?
                ORDER BY rank_score ASC
                LIMIT 10
            """
            fts_rows = self._conn.execute(fts_sql, [*params, match_expr]).fetchall()
            for rank, fr in enumerate(fts_rows, 1):
                sid = fr["song_id"]
                scores[sid] = scores.get(sid, 0.0) + (10.0 / (rank + 1))

        top_sids = sorted(scores.keys(), key=lambda s: (-scores[s], s))[:top_k]
        results: list[dict[str, Any]] = []
        for sid in top_sids:
            r = row_map[sid]
            item: dict[str, Any] = {
                "song_id": sid,
                "layer": r["layer"],
                "title_ja": r["title_ja"],
                "title_zh": r["title_zh"],
                "aliases": json.loads(r["aliases_json"]),
                "in_universe": json.loads(r["in_universe_json"]),
                "lyrics_zh": r["lyrics_zh"],
            }
            if include_out_of_universe:
                item["out_of_universe"] = json.loads(r["out_of_universe_json"])
            if include_ja:
                item["lyrics_ja"] = r["lyrics_ja"]
            results.append(item)
        return results

    # ------------------------------------------------------------------
    # 5. Style lines sampler
    # ------------------------------------------------------------------
    def sample_style_lines(
        self,
        emotion_tone: str | None = None,
        query_vector: Sequence[float] | np.ndarray | None = None,
        sanitized_only: bool = True,
        top_k: int = 3,
    ) -> list[dict[str, Any]]:
        if emotion_tone:
            rows = self._conn.execute(
                """
                SELECT line_id, chunk_id, context_prompt, setsuna_reply,
                       setsuna_reply_sanitized, emotion_tone, topic_tag, has_haruki_name
                FROM style_lines WHERE emotion_tone = ?
                ORDER BY line_id ASC
                """,
                (emotion_tone,),
            ).fetchall()
        else:
            rows = self._conn.execute(
                """
                SELECT line_id, chunk_id, context_prompt, setsuna_reply,
                       setsuna_reply_sanitized, emotion_tone, topic_tag, has_haruki_name
                FROM style_lines ORDER BY line_id ASC
                """
            ).fetchall()

        if not rows:
            return []

        if query_vector is not None and len(self._style_matrix) > 0:
            q_vec = _normalize_vec(query_vector)
            scored: list[tuple[float, sqlite3.Row]] = []
            for r in rows:
                idx = self._style_id_to_idx.get(r["line_id"])
                sim = float(self._style_matrix[idx] @ q_vec) if idx is not None else -1.0
                scored.append((sim, r))
            scored.sort(key=lambda x: (-x[0], x[1]["line_id"]))
            chosen = [r for _, r in scored[:top_k]]
        else:
            chosen = rows[:top_k]

        out: list[dict[str, Any]] = []
        for r in chosen:
            item: dict[str, Any] = {
                "line_id": r["line_id"],
                "chunk_id": r["chunk_id"],
                "context_prompt": r["context_prompt"],
                "setsuna_reply_sanitized": r["setsuna_reply_sanitized"],
                "emotion_tone": r["emotion_tone"],
                "topic_tag": r["topic_tag"],
                "has_haruki_name": bool(r["has_haruki_name"]),
            }
            if not sanitized_only:
                item["setsuna_reply"] = r["setsuna_reply"]
            out.append(item)
        return out
