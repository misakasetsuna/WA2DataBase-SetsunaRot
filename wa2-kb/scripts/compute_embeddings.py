#!/usr/bin/env python3
"""Offline vector precomputation for wa2-kb (OpenAI-compatible Embedding API or --mock).

Computes L2-normalized float16 embeddings for:
  - scenes: summary
  - style_lines: context_prompt + " " + setsuna_reply_sanitized
Saves to cache/05_embeddings.npz (or cache/smoke_pilot_embeddings.npz under --pilot-smoke).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

import numpy as np

from llm_client import load_dotenv

REPO_ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = REPO_ROOT / "cache"


def l2_normalize(mat: np.ndarray) -> np.ndarray:
    norms = np.linalg.norm(mat, axis=1, keepdims=True)
    norms = np.where(norms < 1e-12, 1.0, norms)
    return mat / norms


def mock_embed_text(text: str, dim: int = 1024) -> np.ndarray:
    """Deterministic feature-hashed pseudo-vector (similar texts share partial overlap)."""
    vec = np.zeros(dim, dtype=np.float32)
    clean = re.sub(r"\s+", "", text)
    if not clean:
        vec[0] = 1.0
        return vec
    # Character unigrams + bigrams hashed into buckets
    tokens = list(clean) + [clean[i : i + 2] for i in range(max(0, len(clean) - 1))]
    for tok in tokens:
        h = hashlib.sha256(tok.encode("utf-8")).digest()
        idx = int.from_bytes(h[:4], "little") % dim
        sign = 1.0 if (h[4] & 1) == 0 else -1.0
        vec[idx] += sign
    norm = float(np.linalg.norm(vec))
    if norm < 1e-12:
        vec[0] = 1.0
    else:
        vec /= norm
    return vec


def mock_embed_batch(texts: list[str], dim: int = 1024) -> np.ndarray:
    if not texts:
        return np.zeros((0, dim), dtype=np.float16)
    mat = np.stack([mock_embed_text(t, dim=dim) for t in texts], axis=0)
    return l2_normalize(mat).astype(np.float16)


def fetch_embeddings_batch(
    texts: list[str],
    base_url: str,
    api_key: str,
    model: str,
    timeout_sec: int = 60,
) -> np.ndarray:
    url = f"{base_url.rstrip('/')}/embeddings"
    payload = {"model": model, "input": texts, "encoding_format": "float"}
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )
    for attempt in range(1, 4):
        try:
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                body = json.loads(resp.read().decode("utf-8"))
            items = sorted(body["data"], key=lambda x: x["index"])
            arr = np.array([it["embedding"] for it in items], dtype=np.float32)
            return l2_normalize(arr).astype(np.float16)
        except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError) as exc:
            if attempt == 3:
                raise RuntimeError(f"Embedding API failed after 3 attempts: {exc}") from exc
            time.sleep(1.5 * attempt)
    raise RuntimeError("Unreachable")


def load_jsonl(path: Path) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    with path.open("r", encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def embed_with_resume(
    ids: list[str],
    texts: list[str],
    existing: dict[str, np.ndarray],
    dim: int,
    batch_size: int,
    mock: bool,
    base_url: str,
    api_key: str,
    model: str,
    label: str,
) -> tuple[np.ndarray, np.ndarray]:
    if not ids:
        return np.array([], dtype=object), np.zeros((0, dim), dtype=np.float16)

    pending_idx = [i for i, item_id in enumerate(ids) if item_id not in existing]
    print(f"[{label}] total={len(ids)}, cached={len(ids) - len(pending_idx)}, pending={len(pending_idx)}")

    if mock:
        if pending_idx:
            sub_texts = [texts[i] for i in pending_idx]
            vecs = mock_embed_batch(sub_texts, dim=dim)
            for k, i in enumerate(pending_idx):
                existing[ids[i]] = vecs[k]
    else:
        for start in range(0, len(pending_idx), batch_size):
            batch_indices = pending_idx[start : start + batch_size]
            batch_texts = [texts[i] for i in batch_indices]
            vecs = fetch_embeddings_batch(batch_texts, base_url, api_key, model)
            for k, i in enumerate(batch_indices):
                existing[ids[i]] = vecs[k]
            done = min(start + batch_size, len(pending_idx))
            print(f"[{label}] embedded {done}/{len(pending_idx)}")

    ordered_vecs = np.stack([existing[item_id] for item_id in ids], axis=0).astype(np.float16)
    return np.array(ids, dtype=str), ordered_vecs


def main() -> None:
    parser = argparse.ArgumentParser(description="Compute float16 embeddings for wa2-kb.")
    parser.add_argument("--mock", action="store_true", help="Use deterministic hash pseudo-vectors (offline)")
    parser.add_argument("--pilot-smoke", action="store_true", help="Use pilot_30_* files -> cache/smoke_pilot_embeddings.npz")
    parser.add_argument("--batch-size", type=int, default=None, help="Batch size (default 32)")
    args = parser.parse_args()

    load_dotenv()
    base_url = os.environ.get("EMBED_BASE_URL", "https://api.siliconflow.cn/v1")
    api_key = os.environ.get("EMBED_API_KEY", "")
    model = os.environ.get("EMBED_MODEL", "BAAI/bge-m3")
    dim = int(os.environ.get("EMBED_DIM", "1024"))
    batch_size = int(args.batch_size or os.environ.get("EMBED_BATCH_SIZE", "32"))

    if not args.mock and not api_key:
        sys.exit("EMBED_API_KEY is required unless --mock is specified.")

    if args.pilot_smoke:
        ann_path = CACHE_DIR / "pilot_30_annotated.jsonl"
        style_path = CACHE_DIR / "pilot_30_style_lines.jsonl"
        out_path = CACHE_DIR / "smoke_pilot_embeddings.npz"
    else:
        ann_path = CACHE_DIR / "03_annotated.jsonl"
        style_path = CACHE_DIR / "04_style_lines.jsonl"
        out_path = CACHE_DIR / "05_embeddings.npz"

    if not ann_path.exists():
        sys.exit(f"Missing input file: {ann_path}")

    scenes = load_jsonl(ann_path)
    styles = load_jsonl(style_path)

    scene_ids = [s["chunk_id"] for s in scenes]
    scene_texts = [s["summary"] for s in scenes]

    style_ids = [f"sl_{idx:05d}" for idx in range(1, len(styles) + 1)]
    style_texts = [f"{s['context_prompt']} {s['setsuna_reply_sanitized']}".strip() for s in styles]

    # Resume from existing npz if compatible
    existing_scenes: dict[str, np.ndarray] = {}
    existing_styles: dict[str, np.ndarray] = {}
    effective_model = f"mock-hash-{dim}" if args.mock else model
    if out_path.exists():
        prev = np.load(out_path, allow_pickle=False)
        if str(prev["model_name"]) == effective_model and int(prev["dim"]) == dim:
            for sid, vec in zip(prev["scene_ids"], prev["scene_vectors"]):
                existing_scenes[str(sid)] = vec
            for lid, vec in zip(prev["style_ids"], prev["style_vectors"]):
                existing_styles[str(lid)] = vec

    t0 = time.perf_counter()
    s_ids_arr, s_vecs = embed_with_resume(
        scene_ids, scene_texts, existing_scenes, dim, batch_size, args.mock, base_url, api_key, model, "scenes"
    )
    l_ids_arr, l_vecs = embed_with_resume(
        style_ids, style_texts, existing_styles, dim, batch_size, args.mock, base_url, api_key, model, "style_lines"
    )

    np.savez_compressed(
        out_path,
        scene_ids=s_ids_arr,
        scene_vectors=s_vecs,
        style_ids=l_ids_arr,
        style_vectors=l_vecs,
        model_name=np.array(effective_model),
        dim=np.array(dim, dtype=np.int32),
    )
    elapsed = time.perf_counter() - t0
    print(
        f"OK: saved {out_path} in {elapsed:.2f}s "
        f"(scenes={s_vecs.shape}, styles={l_vecs.shape}, dtype={s_vecs.dtype}, model={effective_model})"
    )


if __name__ == "__main__":
    main()
