"""Command-line interface for read-only wa2-kb queries.

Usage:
  python -m wa2_kb.cli [--db dist/wa2_kb.sqlite] stats
  python -m wa2_kb.cli [--db ...] search "成田机场 粉雪" --layers L1_REALITY --mask-intimate
  python -m wa2_kb.cli [--db ...] song "WHITE ALBUM" --layers L1_REALITY
  python -m wa2_kb.cli [--db ...] lorebook "去成田机场送别和纱" --layers L1_REALITY
  python -m wa2_kb.cli [--db ...] neighbors ic_0001_c01 --window 1 --include-ja
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from .retriever import WA2KnowledgeBase

DEFAULT_DB = Path(__file__).resolve().parent.parent / "dist" / "wa2_kb.sqlite"


def parse_csv_opt(val: str | None) -> list[str] | None:
    if not val:
        return None
    return [x.strip() for x in val.split(",") if x.strip()]


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Read-only CLI for wa2-kb.")
    parser.add_argument("--db", type=str, default=str(DEFAULT_DB), help="Path to wa2_kb SQLite file")
    sub = parser.add_subparsers(dest="cmd", required=True)

    # stats
    sub.add_parser("stats", help="Show database metadata and memory/speed stats")

    # search
    p_search = sub.add_parser("search", help="Search scenes via FTS5 (+ optional filters)")
    p_search.add_argument("query", type=str, help="Search keywords")
    p_search.add_argument("--layers", type=str, default=None, help="Comma-separated layers")
    p_search.add_argument("--knowledge", type=str, default=None, help="Comma-separated setsuna_knowledge values")
    p_search.add_argument("--mask-intimate", action="store_true", help="Mask zh_text/ja_text on intimate chunks")
    p_search.add_argument("--include-ja", action="store_true", help="Include Japanese text")
    p_search.add_argument("--top-k", type=int, default=5, help="Max results")

    # song
    p_song = sub.add_parser("song", help="Search songs by title, alias, or lyrics")
    p_song.add_argument("query", type=str, help="Song title, alias, or lyric snippet")
    p_song.add_argument("--layers", type=str, default=None, help="Comma-separated layers")
    p_song.add_argument("--include-oou", action="store_true", help="Include out_of_universe real-world metadata")
    p_song.add_argument("--include-ja", action="store_true", help="Include Japanese lyrics")
    p_song.add_argument("--top-k", type=int, default=3, help="Max results")

    # lorebook
    p_lb = sub.add_parser("lorebook", help="Scan lorebook entries matching text")
    p_lb.add_argument("text", type=str, help="Input message text")
    p_lb.add_argument("--layers", type=str, default=None, help="Comma-separated layers")
    p_lb.add_argument("--max-hops", type=int, default=1, help="Max recursion hops (default 1)")
    p_lb.add_argument("--budget", type=int, default=450, help="Char/token budget")

    # neighbors
    p_nb = sub.add_parser("neighbors", help="Expand previous/next chunks around a chunk_id")
    p_nb.add_argument("chunk_id", type=str, help="Center chunk_id")
    p_nb.add_argument("--window", type=int, default=1, help="Window size each side")
    p_nb.add_argument("--include-ja", action="store_true", help="Include Japanese text")
    p_nb.add_argument("--mask-intimate", action="store_true", help="Mask intimate text")

    args = parser.parse_args(argv)
    with WA2KnowledgeBase(args.db) as kb:
        if args.cmd == "stats":
            out = kb.get_stats()
        elif args.cmd == "search":
            out = kb.search_scenes(
                keywords=args.query,
                layers=parse_csv_opt(args.layers),
                knowledge_in=parse_csv_opt(args.knowledge),
                mask_intimate_text=args.mask_intimate,
                include_ja=args.include_ja,
                top_k=args.top_k,
            )
        elif args.cmd == "song":
            out = kb.search_songs(
                query=args.query,
                layers=parse_csv_opt(args.layers),
                include_out_of_universe=args.include_oou,
                include_ja=args.include_ja,
                top_k=args.top_k,
            )
        elif args.cmd == "lorebook":
            out = kb.scan_lorebook(
                recent_messages=args.text,
                layers=parse_csv_opt(args.layers),
                max_hops=args.max_hops,
                token_budget=args.budget,
            )
        elif args.cmd == "neighbors":
            out = kb.get_neighbors(
                chunk_id=args.chunk_id,
                window=args.window,
                include_ja=args.include_ja,
                mask_intimate_text=args.mask_intimate,
            )
        else:
            sys.exit(f"Unknown command: {args.cmd}")

    print(json.dumps(out, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
