#!/usr/bin/env python3
"""Pluggable LLM client for wa2-kb supporting `agy_cli` and `openai_compat` backends."""

from __future__ import annotations

import json
import os
import subprocess
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent


def load_dotenv(env_path: Path | None = None) -> dict[str, str]:
    """Load key=value pairs from .env without overriding existing environment variables."""
    path = env_path or (REPO_ROOT / ".env")
    loaded: dict[str, str] = {}
    if not path.exists():
        return loaded
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip()
        v = v.strip().strip('"').strip("'")
        loaded[k] = v
        os.environ.setdefault(k, v)
    return loaded


@dataclass
class LLMResult:
    content: str
    elapsed_sec: float
    backend: str
    model: str
    usage: dict[str, Any] = field(default_factory=dict)


class BaseLLMClient:
    backend_name: str = "base"
    model_name: str = ""

    def complete_json(self, system_prompt: str, user_prompt: str) -> LLMResult:
        raise NotImplementedError


class AgyCLIClient(BaseLLMClient):
    """Subprocess wrapper around `agy -p ... --output-format json` in a dedicated empty workdir."""

    backend_name = "agy_cli"

    def __init__(
        self,
        cli_bin: str | None = None,
        model: str | None = None,
        timeout_sec: int | None = None,
        workdir: Path | None = None,
    ) -> None:
        self.cli_bin = cli_bin or os.environ.get("AGY_CLI_BIN", "agy")
        self.model_name = model or os.environ.get("AGY_MODEL", "gemini-4-hydrogen-low")
        self.timeout_sec = int(timeout_sec or os.environ.get("AGY_TIMEOUT_SEC", "90"))
        self.workdir = workdir or (REPO_ROOT / "cache" / "_agy_workdir")
        self.workdir.mkdir(parents=True, exist_ok=True)

    def complete_json(self, system_prompt: str, user_prompt: str) -> LLMResult:
        merged_prompt = (
            "【硬性指令】仅输出合法 JSON 对象，严禁输出 Markdown 代码块以外的解释文字，禁止调用任何工具。\n\n"
            f"{system_prompt}\n\n"
            f"{user_prompt}"
        )
        cmd = [
            self.cli_bin,
            "-p",
            merged_prompt,
            "--model",
            self.model_name,
            "--disable-slash-commands",
            "--output-format",
            "json",
            "--print-timeout",
            f"{self.timeout_sec}s",
        ]
        t0 = time.perf_counter()
        proc = subprocess.run(
            cmd,
            cwd=str(self.workdir),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=self.timeout_sec + 20,
        )
        elapsed = time.perf_counter() - t0
        if proc.returncode != 0:
            raise RuntimeError(
                f"agy_cli exited with code {proc.returncode}: {proc.stderr.strip() or proc.stdout.strip()[:400]}"
            )

        raw_out = proc.stdout.strip()
        usage: dict[str, Any] = {}
        content = raw_out
        try:
            envelope = json.loads(raw_out)
            if isinstance(envelope, dict):
                if isinstance(envelope.get("usage"), dict):
                    usage = envelope["usage"]
                elif isinstance(envelope.get("stats"), dict):
                    usage = envelope["stats"]
                for key in ("result", "response", "text", "content", "output"):
                    if isinstance(envelope.get(key), str):
                        content = envelope[key]
                        break
        except json.JSONDecodeError:
            pass

        return LLMResult(
            content=content,
            elapsed_sec=elapsed,
            backend=self.backend_name,
            model=self.model_name,
            usage=usage,
        )


class OpenAICompatClient(BaseLLMClient):
    """Standard OpenAI-compatible HTTP Chat Completions client (e.g., DeepSeek, Zhipu, OpenAI)."""

    backend_name = "openai_compat"

    def __init__(
        self,
        base_url: str | None = None,
        api_key: str | None = None,
        model: str | None = None,
        timeout_sec: int | None = None,
    ) -> None:
        self.base_url = (
            base_url or os.environ.get("LLM_BASE_URL", "https://api.deepseek.com/v1")
        ).rstrip("/")
        self.api_key = api_key or os.environ.get("LLM_API_KEY", "")
        self.model_name = model or os.environ.get("LLM_MODEL", "deepseek-chat")
        self.timeout_sec = int(timeout_sec or os.environ.get("LLM_TIMEOUT_SEC", "90"))
        if not self.api_key:
            raise ValueError("LLM_API_KEY is required when LLM_BACKEND=openai_compat")

    def complete_json(self, system_prompt: str, user_prompt: str) -> LLMResult:
        url = f"{self.base_url}/chat/completions"
        payload = {
            "model": self.model_name,
            "temperature": 0.2,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        }
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=data,
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {self.api_key}",
            },
            method="POST",
        )
        t0 = time.perf_counter()
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_sec) as resp:
                raw_body = resp.read().decode("utf-8")
        except urllib.error.HTTPError as e:
            err_text = e.read().decode("utf-8", errors="replace")[:500]
            raise RuntimeError(f"HTTP {e.code} from {url}: {err_text}") from e
        elapsed = time.perf_counter() - t0

        parsed = json.loads(raw_body)
        choices = parsed.get("choices") or []
        if not choices:
            raise RuntimeError(f"Empty choices from {url}: {raw_body[:300]}")
        content = choices[0]["message"]["content"]
        usage = parsed.get("usage") or {}
        return LLMResult(
            content=content,
            elapsed_sec=elapsed,
            backend=self.backend_name,
            model=self.model_name,
            usage=usage,
        )


def create_llm_client(backend_override: str | None = None) -> BaseLLMClient:
    load_dotenv()
    backend = (backend_override or os.environ.get("LLM_BACKEND", "agy_cli")).strip().lower()
    if backend == "agy_cli":
        return AgyCLIClient()
    if backend == "openai_compat":
        return OpenAICompatClient()
    raise ValueError(f"Unsupported LLM_BACKEND: {backend!r} (expected 'agy_cli' or 'openai_compat')")
