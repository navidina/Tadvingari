"""Service settings read from environment variables."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field

from .voices import BY_ID, CATALOG, parse_model_ref

_MODEL_NAME = re.compile(r"^[A-Za-z0-9_.\-]+$")


def _bool(value: str | None, default: bool) -> bool:
    if value is None or value.strip() == "":
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _int(value: str | None, default: int) -> int:
    try:
        return int(value) if value not in (None, "") else default
    except ValueError:
        return default


def _float(value: str | None, default: float) -> float:
    try:
        return float(value) if value not in (None, "") else default
    except ValueError:
        return default


def parse_voice_map(raw: str | None) -> dict[str, str]:
    """Catalog defaults overridden by `PIPER_VOICE_MAP` (`fa-mina=fa_IR-gyro-medium,fa-sara=x#1`).

    Unknown voice ids and model names that could escape the voices directory are rejected, so a
    typo fails at startup instead of at the first request.
    """
    mapping = {v.id: v.default_model for v in CATALOG}
    for part in (raw or "").split(","):
        if not part.strip():
            continue
        voice_id, sep, model = part.partition("=")
        voice_id, model = voice_id.strip(), model.strip()
        if not sep or not model:
            raise ValueError(f"PIPER_VOICE_MAP entry '{part.strip()}' must look like <voice id>=<piper model>")
        if voice_id not in BY_ID:
            raise ValueError(f"PIPER_VOICE_MAP: unknown voice id '{voice_id}' (known: {', '.join(BY_ID)})")
        name, _ = parse_model_ref(model)
        if not _MODEL_NAME.match(name) or name.startswith("."):
            raise ValueError(f"PIPER_VOICE_MAP: invalid model name '{name}'")
        mapping[voice_id] = model
    return mapping


@dataclass(frozen=True)
class Settings:
    voices_dir: str = "/models"
    voice_map: dict[str, str] = field(default_factory=lambda: parse_voice_map(None))
    use_cuda: bool = False
    max_chars: int = 5000
    concurrency: int = 1
    cache_voices: int = 4
    preload: tuple[str, ...] = ()
    sentence_silence: float = 0.2
    response: str = "json"  # json (base64 audio + duration + word timings) | audio (raw WAV)
    api_key: str | None = None
    port: int = 8002

    @staticmethod
    def from_env(env: dict[str, str] | None = None) -> "Settings":
        e = dict(os.environ if env is None else env)
        preload_raw = (e.get("PIPER_PRELOAD") or "").strip()
        if preload_raw.lower() == "all":
            preload = tuple(v.id for v in CATALOG)
        else:
            preload = tuple(p.strip() for p in preload_raw.split(",") if p.strip())
        unknown = [p for p in preload if p not in BY_ID]
        if unknown:
            raise ValueError(f"PIPER_PRELOAD: unknown voice ids {unknown}")
        response = (e.get("PIPER_RESPONSE") or "json").strip().lower()
        if response not in {"json", "audio"}:
            raise ValueError("PIPER_RESPONSE must be json or audio")
        return Settings(
            voices_dir=e.get("PIPER_VOICES_DIR") or "/models",
            voice_map=parse_voice_map(e.get("PIPER_VOICE_MAP")),
            use_cuda=_bool(e.get("PIPER_USE_CUDA"), False),
            max_chars=max(1, _int(e.get("PIPER_MAX_CHARS"), 5000)),
            concurrency=max(1, _int(e.get("PIPER_CONCURRENCY"), 1)),
            cache_voices=max(1, _int(e.get("PIPER_CACHE_VOICES"), 4)),
            preload=preload,
            sentence_silence=min(2.0, max(0.0, _float(e.get("PIPER_SENTENCE_SILENCE"), 0.2))),
            response=response,
            api_key=e.get("TTS_API_KEY") or None,
            port=_int(e.get("PORT"), 8002),
        )
