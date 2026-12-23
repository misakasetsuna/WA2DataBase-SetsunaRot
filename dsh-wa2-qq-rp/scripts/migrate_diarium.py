#!/usr/bin/env python3
"""
Diarium 历史日记无损迁移脚本 -> YukisaiDiary 标准明文目录结构：
  - YukisaiDiary/YYYY/MM/YYYY-MM-DD.md
  - YukisaiDiary/YYYY/MM/assets/YYYY-MM-DD/<safe_filename>

特性：
  1. 只读访问源目录，绝不修改源数据；
  2. 同一天多条日记按时间顺序合并进同一 .md，用 #### HH:mm 小标题分隔，0 覆盖 0 丢字；
  3. 媒体文件名清洗为仅含 [A-Za-z0-9._-\\u4e00-\\u9fa5]，100% 兼容 Markdown 链接与 VPS 中转同步白名单正则；
  4. 同日同名媒体自动加 _2/_3 序号防覆盖，并核对磁盘媒体文件 0 遗漏；
  5. 支持 --dry-run 预演校验。
"""

from __future__ import annotations

import argparse
import collections
import json
import os
import re
import shutil
import sys
from pathlib import Path
from typing import Any

DEFAULT_SOURCE = r"./Diarium_unpacked"
DEFAULT_TARGET = r"./YukisaiDiary"

SAFE_CHAR_RE = re.compile(r"[^A-Za-z0-9._\-\u4e00-\u9fa5]+")
SYNC_REL_RE = re.compile(
    r"^\d{4}/\d{2}/(?:\d{4}-\d{2}-\d{2}\.md|assets/\d{4}-\d{2}-\d{2}/[A-Za-z0-9._\-\u4e00-\u9fa5]+)$"
)
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic", ".bmp"}
VIDEO_EXTS = {".mp4", ".mov", ".webm", ".mkv", ".avi"}


def sanitize_filename(raw_name: str, fallback_stem: str = "media") -> str:
    base = os.path.basename(raw_name.strip())
    stem, ext = os.path.splitext(base)
    ext = ext.lower()
    if ext and not re.match(r"^\.[a-z0-9]+$", ext):
        ext = re.sub(r"[^a-z0-9]", "", ext)
        ext = f".{ext}" if ext else ""

    clean_stem = SAFE_CHAR_RE.sub("_", stem).strip("._-")
    clean_stem = re.sub(r"_+", "_", clean_stem)
    if not clean_stem:
        clean_stem = fallback_stem
    # 避免文件名过长
    if len(clean_stem) > 96:
        clean_stem = clean_stem[:96].rstrip("._-") or fallback_stem
    return f"{clean_stem}{ext}"


def extract_hhmm(dt_str: str) -> str:
    m = re.search(r"\b(\d{2}):(\d{2})(?::\d{2})?\b", dt_str or "")
    if m:
        return f"{m.group(1)}:{m.group(2)}"
    return "00:00"


def format_iso_cst(dt_str: str, fallback_date: str) -> str:
    m = re.match(r"^\s*(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})\s*$", dt_str or "")
    if m:
        return f"{m.group(1)}T{m.group(2)}+08:00"
    m2 = re.match(r"^\s*(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})\s*$", dt_str or "")
    if m2:
        return f"{m2.group(1)}T{m2.group(2)}:00+08:00"
    return f"{fallback_date}T00:00:00+08:00"


def yaml_quote(val: str) -> str:
    escaped = val.replace("\\", "\\\\").replace('"', '\\"')
    return f'"{escaped}"'


def render_media_link(rel_asset_path: str, kind: str, safe_name: str, alt_name: str) -> str:
    ext = os.path.splitext(safe_name)[1].lower()
    is_image = kind == "image" or ext in IMAGE_EXTS
    is_video = kind == "video" or ext in VIDEO_EXTS
    if is_image:
        alt = (alt_name or os.path.splitext(safe_name)[0]).replace("]", "").replace("[", "").strip()
        return f"![{alt}]({rel_asset_path})"
    if is_video:
        return f"[视频: {safe_name}]({rel_asset_path})"
    return f"[{safe_name}]({rel_asset_path})"


def migrate(source_dir: Path, target_dir: Path, dry_run: bool) -> dict[str, Any]:
    entries_path = source_dir / "data" / "entries.json"
    media_root = source_dir / "media"

    if not entries_path.is_file():
        raise FileNotFoundError(f"entries.json not found: {entries_path}")

    with entries_path.open("r", encoding="utf-8") as f:
        entries: list[dict[str, Any]] = json.load(f)

    # 统计源目录 media/ 下的全部磁盘文件，用于迁移后 0 遗漏核对
    source_disk_media: set[str] = set()
    if media_root.is_dir():
        for root, _, files in os.walk(media_root):
            for fn in files:
                abs_p = Path(root) / fn
                rel_p = abs_p.relative_to(source_dir).as_posix()
                source_disk_media.add(rel_p)

    # 按日期分组并按时间顺序排序
    grouped: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)
    for entry in entries:
        date_str = str(entry.get("date") or "").strip()
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", date_str):
            raise ValueError(f"Invalid entry date: {date_str!r} (index={entry.get('index')})")
        grouped[date_str].append(entry)

    total_entries = len(entries)
    total_days = len(grouped)
    multi_entry_days = 0
    total_media_copied = 0
    total_media_renamed_collision = 0
    referenced_source_media: set[str] = set()
    missing_source_media: list[str] = []
    invalid_sync_paths: list[str] = []
    sample_md_paths: list[str] = []
    sample_media_paths: list[str] = []

    if not dry_run:
        target_dir.mkdir(parents=True, exist_ok=True)
        nomedia = target_dir / ".nomedia"
        if not nomedia.exists():
            nomedia.write_text("", encoding="utf-8")

    for date_str in sorted(grouped.keys()):
        day_entries = sorted(
            grouped[date_str],
            key=lambda e: (str(e.get("datetime") or ""), int(e.get("index") or 0)),
        )
        if len(day_entries) > 1:
            multi_entry_days += 1

        yyyy, mm, _dd = date_str.split("-")
        month_dir = target_dir / yyyy / mm
        md_path = month_dir / f"{date_str}.md"
        md_sync_rel = f"{yyyy}/{mm}/{date_str}.md"
        if not SYNC_REL_RE.match(md_sync_rel):
            invalid_sync_paths.append(md_sync_rel)

        assets_dir = month_dir / "assets" / date_str
        used_asset_names: set[str] = set()

        first_time = extract_hhmm(str(day_entries[0].get("datetime") or ""))
        latest_updated_at = format_iso_cst(
            str(day_entries[-1].get("datetime") or ""), date_str
        )

        # 汇总当日 tags（保持去重与顺序）
        day_tags: list[str] = []
        seen_tags: set[str] = set()
        for e in day_entries:
            for t in e.get("tags") or []:
                ts = str(t).strip()
                if ts and ts not in seen_tags:
                    seen_tags.add(ts)
                    day_tags.append(ts)

        frontmatter_lines = [
            "---",
            f"date: {date_str}",
            f"time: {yaml_quote(first_time)}",
            "stage: finalized",
            "has_setsuna_note: false",
            "source: diarium",
            f"updated_at: {yaml_quote(latest_updated_at)}",
        ]
        if day_tags:
            tags_yaml = ", ".join(yaml_quote(t) for t in day_tags)
            frontmatter_lines.append(f"tags: [{tags_yaml}]")
        frontmatter_lines.append("---")

        body_blocks: list[str] = []
        is_multi = len(day_entries) > 1

        for e_idx, entry in enumerate(day_entries):
            hhmm = extract_hhmm(str(entry.get("datetime") or ""))
            heading = str(entry.get("heading") or "").strip()
            raw_text = str(entry.get("text") or "").replace("\r\n", "\n").strip()

            entry_parts: list[str] = []
            if is_multi:
                sub_title = f"#### {hhmm} · {heading}" if heading else f"#### {hhmm}"
                entry_parts.append(sub_title)
            elif heading:
                entry_parts.append(f"## {heading}")

            if raw_text:
                entry_parts.append(raw_text)

            # 复制该条日记对应的全部媒体文件并生成相对路径引用
            media_links: list[str] = []
            for m_idx, media_item in enumerate(entry.get("media") or []):
                rel_file = str(media_item.get("file") or "").replace("\\", "/").strip()
                if not rel_file:
                    continue
                src_media_path = source_dir / rel_file
                if not src_media_path.is_file():
                    missing_source_media.append(rel_file)
                    continue

                referenced_source_media.add(rel_file)
                base_safe = sanitize_filename(
                    os.path.basename(rel_file), fallback_stem=f"media_{e_idx + 1}_{m_idx + 1}"
                )
                stem, ext = os.path.splitext(base_safe)
                candidate = base_safe
                seq = 2
                while candidate.lower() in used_asset_names:
                    candidate = f"{stem}_{seq}{ext}"
                    seq += 1
                    total_media_renamed_collision += 1
                used_asset_names.add(candidate.lower())

                asset_sync_rel = f"{yyyy}/{mm}/assets/{date_str}/{candidate}"
                if not SYNC_REL_RE.match(asset_sync_rel):
                    invalid_sync_paths.append(asset_sync_rel)

                if not dry_run:
                    assets_dir.mkdir(parents=True, exist_ok=True)
                    dest_media_path = assets_dir / candidate
                    shutil.copy2(src_media_path, dest_media_path)

                total_media_copied += 1
                if len(sample_media_paths) < 5:
                    sample_media_paths.append(asset_sync_rel)

                md_rel_link = f"assets/{date_str}/{candidate}"
                media_links.append(
                    render_media_link(
                        md_rel_link,
                        str(media_item.get("kind") or ""),
                        candidate,
                        str(media_item.get("name") or ""),
                    )
                )

            if media_links:
                entry_parts.append("\n".join(media_links))

            if entry_parts:
                body_blocks.append("\n\n".join(entry_parts))

        md_content = "\n".join(frontmatter_lines) + "\n\n" + "\n\n".join(body_blocks).rstrip() + "\n"

        if not dry_run:
            month_dir.mkdir(parents=True, exist_ok=True)
            tmp_path = md_path.with_suffix(".md.tmp")
            tmp_path.write_text(md_content, encoding="utf-8", newline="\n")
            os.replace(tmp_path, md_path)

        if len(sample_md_paths) < 5 or is_multi and len(sample_md_paths) < 8:
            if md_sync_rel not in sample_md_paths:
                sample_md_paths.append(md_sync_rel)

    unreferenced_disk_media = sorted(source_disk_media - referenced_source_media)

    return {
        "dry_run": dry_run,
        "source_dir": str(source_dir),
        "target_dir": str(target_dir),
        "total_entries": total_entries,
        "total_md_files": total_days,
        "multi_entry_days": multi_entry_days,
        "source_disk_media_count": len(source_disk_media),
        "total_media_copied": total_media_copied,
        "media_collision_renames": total_media_renamed_collision,
        "missing_source_media": missing_source_media,
        "unreferenced_disk_media": unreferenced_disk_media,
        "invalid_sync_paths": invalid_sync_paths,
        "sample_md_paths": sample_md_paths,
        "sample_media_paths": sample_media_paths,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Migrate Diarium unpacked archive to YukisaiDiary")
    parser.add_argument("--source", default=DEFAULT_SOURCE, help="Read-only Diarium_unpacked path")
    parser.add_argument("--target", default=DEFAULT_TARGET, help="Target YukisaiDiary path")
    parser.add_argument("--dry-run", action="store_true", help="Validate without writing any files")
    args = parser.parse_args()

    stats = migrate(Path(args.source), Path(args.target), dry_run=args.dry_run)
    print(json.dumps(stats, ensure_ascii=False, indent=2))

    if stats["missing_source_media"] or stats["unreferenced_disk_media"] or stats["invalid_sync_paths"]:
        print("ERROR: Verification anomalies detected!", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
