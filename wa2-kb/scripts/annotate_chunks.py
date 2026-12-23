#!/usr/bin/env python3
"""Task 2: Pluggable chunk annotation + Setsuna style-line extraction with --pilot 30 & resume.

Guardrail: Step 2A only runs pilot mode (--pilot 30). Full batch requires explicit --allow-full.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
import re
import sys
import threading
import time
from pathlib import Path
from typing import Any

import yaml

from llm_client import BaseLLMClient, create_llm_client, load_dotenv

REPO_ROOT = Path(__file__).resolve().parent.parent

CHARACTER_CANONICAL_MAP: dict[str, str] = {
    "春希": "北原春希",
    "北原": "北原春希",
    "春希君": "北原春希",
    "北原君": "北原春希",
    "北原前辈": "北原春希",
    "雪菜": "小木曾雪菜",
    "小木曾": "小木曾雪菜",
    "小木曽": "小木曾雪菜",
    "小木曽雪菜": "小木曾雪菜",
    "小雪": "小木曾雪菜",
    "雪菜姐": "小木曾雪菜",
    "和纱": "冬马和纱",
    "冬马": "冬马和纱",
    "冬馬": "冬马和纱",
    "冬馬かずさ": "冬马和纱",
    "かずさ": "冬马和纱",
    "武也": "饭冢武也",
    "饭冢": "饭冢武也",
    "饭塚": "饭冢武也",
    "飯塚": "饭冢武也",
    "饭塚武也": "饭冢武也",
    "依绪": "水泽依绪",
    "水沢": "水泽依绪",
    "水泽": "水泽依绪",
    "水沢依绪": "水泽依绪",
    "小春": "杉浦小春",
    "杉浦": "杉浦小春",
    "小春春": "杉浦小春",
    "千晶": "和泉千晶",
    "和泉": "和泉千晶",
    "濑能千晶": "和泉千晶",
    "瀬能千晶": "和泉千晶",
    "濑之内晶": "和泉千晶",
    "瀬之内晶": "和泉千晶",
    "麻理": "风冈麻理",
    "风冈": "风冈麻理",
    "麻理姐": "风冈麻理",
    "麻理小姐": "风冈麻理",
    "孝宏": "小木曾孝宏",
    "小木曽孝宏": "小木曾孝宏",
    "曜子": "冬马曜子",
    "冬馬曜子": "冬马曜子",
    "曜子女士": "冬马曜子",
    "耀子": "冬马曜子",
    "朋": "柳原朋",
    "柳原": "柳原朋",
    "政宗": "小木曾政宗",
    "雪菜父": "小木曾政宗",
    "雪菜父亲": "小木曾政宗",
    "雪菜的父亲": "小木曾政宗",
    "雪菜爸爸": "小木曾政宗",
    "小木曾父": "小木曾政宗",
    "小木曽父": "小木曾政宗",
    "秋子": "小木曾秋子",
    "雪菜母": "小木曾秋子",
    "雪菜母亲": "小木曾秋子",
    "雪菜的母亲": "小木曾秋子",
    "雪菜妈妈": "小木曾秋子",
    "小木曾母": "小木曾秋子",
    "小木曽母": "小木曾秋子",
    "松冈": "松冈宗一郎",
    "松冈编辑": "松冈宗一郎",
    "滨田": "滨田",
    "浜田": "滨田",
    "浜田先生": "滨田",
    "浜田主编": "滨田",
    "美代子": "工藤美代子",
    "工藤": "工藤美代子",
    "工藤小姐": "工藤美代子",
    "美穗子": "矢田美穗子",
    "美穂子": "矢田美穗子",
    "矢田": "矢田美穗子",
    "亲志": "早坂亲志",
    "親志": "早坂亲志",
    "早坂": "早坂亲志",
    "佐和子": "雨宫佐和子",
    "雨宮佐和子": "雨宫佐和子",
    "佐和子姐": "雨宫佐和子",
    "亚子": "杉浦亚子",
    "亜子": "杉浦亚子",
    "铃木": "铃木",
    "鈴木": "铃木",
}


def normalize_character_name(name: str) -> str:
    cleaned = name.strip()
    return CHARACTER_CANONICAL_MAP.get(cleaned, cleaned)


def normalize_character_list(names: list[str]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for raw in names:
        norm = normalize_character_name(raw)
        if norm and norm not in seen:
            seen.add(norm)
            result.append(norm)
    return result


def load_config() -> dict[str, Any]:
    with (REPO_ROOT / "config.yaml").open("r", encoding="utf-8") as f:
        return yaml.safe_load(f)


def load_canonical_characters(cfg: dict[str, Any]) -> list[str]:
    seed_path = Path(cfg["raw_unpacked_dir"]) / "entities_seed.json"
    if not seed_path.exists():
        return [
            "北原春希", "小木曾雪菜", "冬马和纱", "杉浦小春", "和泉千晶",
            "饭冢武也", "风冈麻理", "冬马曜子", "水泽依绪", "柳原朋", "小木曾孝宏",
        ]
    data = json.loads(seed_path.read_text(encoding="utf-8"))
    raw_chars = [item["name"] for item in data.get("characters_by_dialogue_count", [])[:40]]
    return normalize_character_list(raw_chars)


def extract_json_object(raw_text: str) -> dict[str, Any]:
    text = raw_text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    try:
        obj = json.loads(text)
        if isinstance(obj, dict):
            return obj
    except json.JSONDecodeError:
        pass
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end > start:
        obj = json.loads(text[start : end + 1])
        if isinstance(obj, dict):
            return obj
    raise ValueError(f"Failed to parse JSON object from output: {raw_text[:200]!r}")


def chunk_has_setsuna_dialogue(chunk: dict[str, Any]) -> bool:
    for line in chunk.get("zh_lines") or []:
        spk = (line.get("speaker") or "").strip()
        if spk in ("雪菜", "小木曾雪菜", "小木曽雪菜"):
            return True
    return False


def build_system_prompt(cfg: dict[str, Any], canonical_chars: list[str]) -> str:
    ann = cfg["annotation"]
    style = cfg["style_extraction"]
    knowledge_enum = " / ".join(ann["setsuna_knowledge_enum"])
    emotion_enum = " / ".join(ann["emotion_tone_enum"])
    chars_hint = "、".join(canonical_chars[:28])

    return f"""你是《白色相簿2》（WHITE ALBUM2）通用只读知识库的数据标注专家。
你的唯一任务是阅读给定的剧情/访谈切片，严格输出一个合法 JSON 对象（禁止输出任何额外说明或 Markdown 以外的内容，禁止调用任何工具）。

【输出 JSON Schema】
{{
  "summary": "纯客观中文摘要。常规切片（char_count_zh >= {ann.get('short_chunk_threshold', 80)}）严格 {ann['summary_min_chars']}–{ann['summary_max_chars']} 字；极短过场切片（char_count_zh < {ann.get('short_chunk_threshold', 80)}）允许 {ann.get('short_summary_min_chars', 15)}–{ann.get('short_summary_max_chars', 80)} 字，忠实概括即可，严禁为凑字数脑补编造剧情",
  "date_label": "能确定的日期/季节/阶段标签（如 12月24日、IC学园祭前夕、情人节），无法确定填空字符串 \\"\\"",
  "location": "具体地点（如 峰城大附属高中音乐室、成田机场、开樱社编辑部），无法确定填空字符串 \\"\\"",
  "characters_present": ["在场人物标准全称数组，统一使用规范全称：{chars_hint}；访谈类填受访者/记者名"],
  "pov_character": "视角人物标准全称（如 北原春希、小木曾雪菜、冬马和纱、旁白、访谈者）",
  "setsuna_knowledge": "严格枚举三选一：{knowledge_enum}",
  "key_entities": ["{ann['key_entities_min']}–{ann['key_entities_max']} 个关键意象/地点/事件词"],
  "emotion_tone": "严格枚举十三选一：{emotion_enum}",
  "safety_level": "normal 或 intimate",
  "style_lines": [
    {{
      "context_prompt": "雪菜发言前的简短对话语境/对方提问（纯中文）",
      "setsuna_reply": "雪菜原话（严格 {style['reply_min_chars']}–{style['reply_max_chars']} 字，自然口语，过滤长篇舞台腔独白）",
      "setsuna_reply_sanitized": "去春希脱敏版原话（严格禁止出现 春希/春希君/春希くん/北原，自然去掉称呼或改为‘你’，保持口语自然通顺，同样 {style['reply_min_chars']}–{style['reply_max_chars']} 字）",
      "emotion_tone": "严格使用上方十三选一情绪枚举",
      "topic_tag": "简短话题标签（2–8字，如 日常关心、音乐练习、恋爱试探）"
    }}
  ]
}}

【关键判定规则】
1. setsuna_knowledge 严格区分：
   - FIRSTHAND：小木曾雪菜本人亲历、在场、或本段为雪菜第一人称/贴身视角。
   - HEARD_LATER：当时雪菜不在场，但在雪菜 TE 世界线中后续已被告知或知晓该事件大意（例如 IC 轻音部前期危机、春希在开樱社实习/工作风波、Live 台下观众反响、冬马公演中止新闻等）。
   - UNSEEN：雪菜不在场且无人告知，包括春希与冬马私下独处（如斯特拉斯堡/浮气线）、冬马与曜子私谈、CC 三女支线（小春/千晶/麻理）、《雪融雪降》两年前往事、以及现实世界主创访谈（out_of_universe）。
2. summary 字数硬红线：常规切片（char_count_zh >= {ann.get('short_chunk_threshold', 80)}）必须在 {ann['summary_min_chars']}–{ann['summary_max_chars']} 字之间；极短切片（char_count_zh < {ann.get('short_chunk_threshold', 80)}）必须在 {ann.get('short_summary_min_chars', 15)}–{ann.get('short_summary_max_chars', 80)} 字之间（忠实概括，严禁脑补）。
3. style_lines 规则：
   - 仅当输入明确提示 `extract_style_lines: true` 时才抽取（最多 {style['max_pairs_per_chunk']} 组，宁缺毋滥）；否则必须输出空数组 `[]`。
   - `setsuna_reply_sanitized` 中绝对不能包含 `春希`、`春希君`、`春希くん`、`北原` 中任何一个词。
4. 若提供日文原文 `ja_text`，仅作语气与视角辅助参考，所有输出字段必须为纯中文。"""


def build_user_prompt(
    chunk: dict[str, Any], extract_style: bool, retry_feedback: str | None = None
) -> str:
    ja_block = ""
    if chunk.get("ja_text"):
        ja_block = f"\n\n【日文参考原文】\n{chunk['ja_text']}"

    fb_block = ""
    if retry_feedback:
        fb_block = f"\n\n【上次输出校验失败，请严格修正以下问题后重新输出完整 JSON】\n{retry_feedback}"

    return (
        f"【切片元信息】\n"
        f"- chunk_id: {chunk['chunk_id']}\n"
        f"- doc_id: {chunk['doc_id']}\n"
        f"- layer: {chunk['layer']}\n"
        f"- source_type: {chunk['source_type']}\n"
        f"- timeline_block: {chunk['timeline_block']}\n"
        f"- char_count_zh: {chunk.get('char_count_zh', len(chunk.get('zh_text') or ''))}\n"
        f"- preset_safety_level: {chunk['safety_level']}\n"
        f"- extract_style_lines: {'true' if extract_style else 'false'}\n\n"
        f"【中文原文】\n{chunk['zh_text']}"
        f"{ja_block}"
        f"{fb_block}"
    )


def validate_output(
    data: dict[str, Any],
    chunk: dict[str, Any],
    extract_style: bool,
    cfg: dict[str, Any],
) -> tuple[dict[str, Any] | None, list[dict[str, Any]], list[str]]:
    errors: list[str] = []
    ann_cfg = cfg["annotation"]
    style_cfg = cfg["style_extraction"]
    forbidden_re = re.compile(style_cfg["haruki_forbidden_regex"])

    # summary (relax floor for ultra-short transition chunks char_count_zh < 80)
    summary = str(data.get("summary") or "").strip()
    short_thresh = int(ann_cfg.get("short_chunk_threshold", 80))
    chunk_chars = int(chunk.get("char_count_zh", len(chunk.get("zh_text") or "")))
    if chunk_chars < short_thresh:
        s_min = int(ann_cfg.get("short_summary_min_chars", 15))
        s_max = int(ann_cfg.get("short_summary_max_chars", 80))
    else:
        s_min = int(ann_cfg["summary_min_chars"])
        s_max = int(ann_cfg["summary_max_chars"])
    if not (s_min <= len(summary) <= s_max):
        errors.append(
            f"summary length is {len(summary)}, must be strictly between {s_min} and {s_max} chars "
            f"(chunk char_count_zh={chunk_chars})"
        )

    # date_label & location
    date_label = str(data.get("date_label") or "").strip()
    location = str(data.get("location") or "").strip()

    # characters_present (deterministic full-name normalization + dedup preserving order)
    chars_present = data.get("characters_present")
    if not isinstance(chars_present, list) or not all(isinstance(x, str) for x in chars_present):
        errors.append("characters_present must be a list of strings")
        chars_present = []
    else:
        chars_present = normalize_character_list(chars_present)

    # pov_character (deterministic full-name normalization)
    pov_character = normalize_character_name(str(data.get("pov_character") or ""))
    if not pov_character:
        errors.append("pov_character must be a non-empty string")

    # setsuna_knowledge
    knowledge = str(data.get("setsuna_knowledge") or "").strip()
    if knowledge not in ann_cfg["setsuna_knowledge_enum"]:
        errors.append(f"setsuna_knowledge={knowledge!r} not in {ann_cfg['setsuna_knowledge_enum']}")

    # key_entities
    key_entities = data.get("key_entities")
    ke_min = int(ann_cfg["key_entities_min"])
    ke_max = int(ann_cfg["key_entities_max"])
    if not isinstance(key_entities, list) or not all(isinstance(x, str) for x in key_entities):
        errors.append("key_entities must be a list of strings")
        key_entities = []
    else:
        key_entities = [x.strip() for x in key_entities if x.strip()]
        if not (ke_min <= len(key_entities) <= ke_max):
            errors.append(f"key_entities count is {len(key_entities)}, must be between {ke_min} and {ke_max}")

    # emotion_tone
    emotion_tone = str(data.get("emotion_tone") or "").strip()
    if emotion_tone not in ann_cfg["emotion_tone_enum"]:
        errors.append(f"emotion_tone={emotion_tone!r} not in {ann_cfg['emotion_tone_enum']}")

    # safety_level (HARD LOCK: never downgrade intimate -> normal)
    safety_level = str(data.get("safety_level") or chunk["safety_level"]).strip()
    if safety_level not in ann_cfg["safety_level_enum"]:
        errors.append(f"safety_level={safety_level!r} not in {ann_cfg['safety_level_enum']}")
    if chunk["safety_level"] == "intimate":
        safety_level = "intimate"

    # style_lines
    valid_styles: list[dict[str, Any]] = []
    raw_styles = data.get("style_lines")
    if extract_style:
        if raw_styles is None:
            raw_styles = []
        if not isinstance(raw_styles, list):
            errors.append("style_lines must be a list")
        else:
            r_min = int(style_cfg["reply_min_chars"])
            r_max = int(style_cfg["reply_max_chars"])
            max_pairs = int(style_cfg["max_pairs_per_chunk"])
            for idx, item in enumerate(raw_styles[:max_pairs]):
                if not isinstance(item, dict):
                    errors.append(f"style_lines[{idx}] must be an object")
                    continue
                ctx = str(item.get("context_prompt") or "").strip()
                rep = str(item.get("setsuna_reply") or "").strip()
                san = str(item.get("setsuna_reply_sanitized") or "").strip()
                emo = str(item.get("emotion_tone") or emotion_tone).strip()
                tag = str(item.get("topic_tag") or "").strip()
                if not ctx:
                    errors.append(f"style_lines[{idx}].context_prompt is empty")
                if not (r_min <= len(rep) <= r_max):
                    errors.append(f"style_lines[{idx}].setsuna_reply len={len(rep)} not in [{r_min}, {r_max}]")
                if not (r_min <= len(san) <= r_max):
                    errors.append(
                        f"style_lines[{idx}].setsuna_reply_sanitized len={len(san)} not in [{r_min}, {r_max}]"
                    )
                if forbidden_re.search(san):
                    errors.append(
                        f"style_lines[{idx}].setsuna_reply_sanitized still contains forbidden name: {san!r}"
                    )
                if emo not in ann_cfg["emotion_tone_enum"]:
                    errors.append(f"style_lines[{idx}].emotion_tone={emo!r} invalid")
                if not tag:
                    errors.append(f"style_lines[{idx}].topic_tag is empty")
                valid_styles.append(
                    {
                        "chunk_id": chunk["chunk_id"],
                        "context_prompt": ctx,
                        "setsuna_reply": rep,
                        "setsuna_reply_sanitized": san,
                        "emotion_tone": emo,
                        "topic_tag": tag,
                        "has_haruki_name": bool(forbidden_re.search(rep)),
                    }
                )

    if errors:
        return None, [], errors

    record = {
        "chunk_id": chunk["chunk_id"],
        "scene_id": chunk["scene_id"],
        "doc_id": chunk["doc_id"],
        "layer": chunk["layer"],
        "source_type": chunk["source_type"],
        "timeline_block": chunk["timeline_block"],
        "summary": summary,
        "date_label": date_label,
        "location": location,
        "characters_present": chars_present,
        "pov_character": pov_character,
        "setsuna_knowledge": knowledge,
        "key_entities": key_entities,
        "emotion_tone": emotion_tone,
        "safety_level": safety_level,
    }
    return record, valid_styles, []


def annotate_one(
    client: BaseLLMClient,
    chunk: dict[str, Any],
    system_prompt: str,
    cfg: dict[str, Any],
) -> dict[str, Any]:
    max_retries = int(cfg["annotation"]["max_retries"])
    extract_style = (
        chunk["layer"] == "L1_REALITY"
        and chunk["safety_level"] == "normal"
        and chunk_has_setsuna_dialogue(chunk)
    )
    feedback: str | None = None
    total_elapsed = 0.0
    total_usage: dict[str, Any] = {}
    last_errors: list[str] = []

    for attempt in range(1, max_retries + 1):
        user_prompt = build_user_prompt(chunk, extract_style=extract_style, retry_feedback=feedback)
        try:
            res = client.complete_json(system_prompt, user_prompt)
            total_elapsed += res.elapsed_sec
            if res.usage:
                total_usage = res.usage
            parsed = extract_json_object(res.content)
            record, styles, errors = validate_output(parsed, chunk, extract_style, cfg)
            if record is not None:
                record["_meta"] = {
                    "attempts": attempt,
                    "elapsed_sec": round(total_elapsed, 3),
                    "backend": res.backend,
                    "model": res.model,
                    "usage": total_usage,
                }
                return {"ok": True, "record": record, "styles": styles}
            last_errors = errors
            feedback = "\n".join(f"- {e}" for e in errors)
        except Exception as exc:
            last_errors = [f"{type(exc).__name__}: {exc}"]
            feedback = f"- 输出解析或调用异常：{exc}。请严格输出合法 JSON 对象。"

    return {
        "ok": False,
        "chunk_id": chunk["chunk_id"],
        "errors": last_errors,
        "elapsed_sec": round(total_elapsed, 3),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Annotate wa2-kb chunks and extract Setsuna style lines.")
    parser.add_argument("--pilot", type=int, default=30, help="Run stratified pilot N chunks (default: 30)")
    parser.add_argument("--allow-full", action="store_true", help="Explicit opt-in required for full batch")
    parser.add_argument("--backend", type=str, default=None, help="Override LLM_BACKEND (agy_cli | openai_compat)")
    parser.add_argument("--concurrency", type=int, default=None, help="Worker concurrency")
    parser.add_argument("--reset", action="store_true", help="Reset pilot output files before running")
    args = parser.parse_args()

    load_dotenv()
    cfg = load_config()
    cache_dir = REPO_ROOT / cfg["cache_dir"]
    chunks_path = cache_dir / "02_chunks.jsonl"
    if not chunks_path.exists():
        sys.exit(f"Missing {chunks_path}. Run scripts/chunk_scenes.py first.")

    if args.pilot <= 0 and not args.allow_full:
        sys.exit("Refusing to run full batch without --allow-full (Step 2A guardrail).")

    chunks_by_id: dict[str, dict[str, Any]] = {}
    all_chunks: list[dict[str, Any]] = []
    with chunks_path.open("r", encoding="utf-8") as f:
        for line in f:
            obj = json.loads(line)
            chunks_by_id[obj["chunk_id"]] = obj
            all_chunks.append(obj)

    if args.pilot > 0:
        pilot_ids_path = cache_dir / "pilot_30_ids.json"
        pilot_spec = json.loads(pilot_ids_path.read_text(encoding="utf-8"))
        target_ids = [item["chunk_id"] for item in pilot_spec["items"][: args.pilot]]
        target_chunks = [chunks_by_id[cid] for cid in target_ids]
        out_ann = cache_dir / "pilot_30_annotated.jsonl"
        out_style = cache_dir / "pilot_30_style_lines.jsonl"
    else:
        target_chunks = all_chunks
        out_ann = cache_dir / "03_annotated.jsonl"
        out_style = cache_dir / "03_style_lines.jsonl"

    out_failed = cache_dir / "failed_chunks.jsonl"

    if args.reset:
        for p in (out_ann, out_style, out_failed):
            if p.exists():
                p.unlink()

    # Resume: skip already annotated chunk_ids
    done_ids: set[str] = set()
    if out_ann.exists():
        with out_ann.open("r", encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    done_ids.add(json.loads(line)["chunk_id"])

    pending = [c for c in target_chunks if c["chunk_id"] not in done_ids]
    print(f"Target chunks: {len(target_chunks)}, already done: {len(done_ids)}, pending: {len(pending)}")

    if not pending:
        out_failed.write_text("", encoding="utf-8")
        print("All target chunks already annotated.")
        return

    client = create_llm_client(args.backend)
    canonical_chars = load_canonical_characters(cfg)
    system_prompt = build_system_prompt(cfg, canonical_chars)

    default_conc = 1 if client.backend_name == "agy_cli" else int(os.environ.get("LLM_CONCURRENCY", "6"))
    concurrency = args.concurrency or default_conc
    print(f"Backend: {client.backend_name} | Model: {client.model_name} | Concurrency: {concurrency}")

    write_lock = threading.Lock()
    failures: list[dict[str, Any]] = []
    ok_count = 0
    retry_count = 0
    t_start = time.perf_counter()

    def process(ch: dict[str, Any]) -> None:
        nonlocal ok_count, retry_count
        res = annotate_one(client, ch, system_prompt, cfg)
        with write_lock:
            if res["ok"]:
                rec = res["record"]
                ok_count += 1
                if rec["_meta"]["attempts"] > 1:
                    retry_count += rec["_meta"]["attempts"] - 1
                with out_ann.open("a", encoding="utf-8") as fa:
                    fa.write(json.dumps(rec, ensure_ascii=False) + "\n")
                if res["styles"]:
                    with out_style.open("a", encoding="utf-8") as fs:
                        for st in res["styles"]:
                            fs.write(json.dumps(st, ensure_ascii=False) + "\n")
                print(
                    f"[OK {ok_count}/{len(pending)}] {rec['chunk_id']} "
                    f"({rec['setsuna_knowledge']}, {rec['emotion_tone']}, len={len(rec['summary'])}, "
                    f"styles={len(res['styles'])}, att={rec['_meta']['attempts']}, {rec['_meta']['elapsed_sec']}s)"
                )
            else:
                failures.append(res)
                print(f"[FAIL] {res['chunk_id']}: {res['errors']}")

    if concurrency <= 1:
        for ch in pending:
            process(ch)
    else:
        with concurrent.futures.ThreadPoolExecutor(max_workers=concurrency) as ex:
            list(ex.map(process, pending))

    with out_failed.open("w", encoding="utf-8") as ff:
        for fail in failures:
            ff.write(json.dumps(fail, ensure_ascii=False) + "\n")

    wall = time.perf_counter() - t_start
    print(
        f"Done in {wall:.1f}s: ok={ok_count}, retries={retry_count}, failed={len(failures)} "
        f"(failed_chunks.jsonl written)"
    )


if __name__ == "__main__":
    main()
