"""Service settings read from environment variables."""

from __future__ import annotations

import os
from dataclasses import dataclass, field


def _bool(value: str | None, default: bool) -> bool:
    if value is None or value.strip() == "":
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _int(value: str | None, default: int) -> int:
    try:
        return int(value) if value not in (None, "") else default
    except ValueError:
        return default


@dataclass(frozen=True)
class Settings:
    model: str = "large-v3"
    device: str = "auto"  # auto | cuda | cpu
    compute_type: str = ""  # empty → float16 on cuda, int8 on cpu
    beam_size: int = 5
    cpu_threads: int = 0
    num_workers: int = 1
    model_dir: str | None = None
    local_files_only: bool = False
    default_language: str = "fa"
    max_upload_mb: int = 500
    concurrency: int = 1
    api_key: str | None = None
    preload: bool = False
    port: int = 8001
    allowed_languages: tuple[str, ...] = field(default=("fa", "en", "ar"))

    @staticmethod
    def from_env(env: dict[str, str] | None = None) -> "Settings":
        e = dict(os.environ if env is None else env)
        return Settings(
            model=e.get("WHISPER_MODEL") or "large-v3",
            device=(e.get("WHISPER_DEVICE") or "auto").lower(),
            compute_type=e.get("WHISPER_COMPUTE_TYPE") or "",
            beam_size=max(1, _int(e.get("WHISPER_BEAM_SIZE"), 5)),
            cpu_threads=max(0, _int(e.get("WHISPER_CPU_THREADS"), 0)),
            num_workers=max(1, _int(e.get("WHISPER_NUM_WORKERS"), 1)),
            model_dir=e.get("WHISPER_MODEL_DIR") or None,
            local_files_only=_bool(e.get("WHISPER_LOCAL_FILES_ONLY"), False),
            default_language=e.get("WHISPER_DEFAULT_LANGUAGE") or "fa",
            max_upload_mb=max(1, _int(e.get("WHISPER_MAX_UPLOAD_MB"), 500)),
            concurrency=max(1, _int(e.get("WHISPER_CONCURRENCY"), 1)),
            api_key=e.get("WHISPER_API_KEY") or None,
            preload=_bool(e.get("WHISPER_PRELOAD"), False),
            port=_int(e.get("PORT"), 8001),
        )

    def resolved_compute_type(self, device: str) -> str:
        if self.compute_type:
            return self.compute_type
        return "float16" if device == "cuda" else "int8"
