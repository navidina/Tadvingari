"""Piper synthesis, text normalization and approximate word timings."""

from __future__ import annotations

import io
import logging
import re
import threading
import unicodedata
import wave
from collections import OrderedDict
from dataclasses import dataclass, field
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Callable, Iterable, Protocol

from .config import Settings
from .voices import BY_ID, CATALOG, default_voice, parse_model_ref

log = logging.getLogger("tts-piper.model")


class UnknownVoice(ValueError):
    """The requested voice id is not in the catalog (or not of the requested language)."""


class VoiceNotInstalled(RuntimeError):
    """The voice's model files are missing from the voices directory."""


# Bidi controls (LRM/RLM/embeddings/isolates), tatweel and BOM: invisible in captions, noise for
# the phonemizer. ZWNJ (U+200C) stays — it is part of Persian spelling (می‌گیرید is one word).
_STRIP = re.compile("[‎‏‪-‮⁦-⁩ـ﻿]")
_ARABIC_TO_PERSIAN = str.maketrans({"ي": "ی", "ى": "ی", "ك": "ک"})
_SPACES = re.compile(r"[ \t  -​  　]+")


def normalize_text(text: str, language: str) -> str:
    out = unicodedata.normalize("NFC", text)
    out = _STRIP.sub("", out)
    if language == "fa":
        out = out.translate(_ARABIC_TO_PERSIAN)
    out = _SPACES.sub(" ", out)
    out = re.sub(r" *\n+ *", "\n", out)
    return out.strip()


def text_words(text: str) -> list[str]:
    """Spoken words: whitespace-separated tokens that hold a letter or digit."""
    return [t for t in text.split() if any(ch.isalnum() for ch in t)]


def _phoneme_words(phonemes: list[str]) -> list[int]:
    """Phoneme count of each spoken word of one sentence (espeak separates words with ' ')."""
    counts: list[int] = []
    current = 0
    has_letter = False
    for p in [*phonemes, " "]:
        if p == " ":
            if has_letter:
                counts.append(max(1, current))
            current, has_letter = 0, False
            continue
        current += 1
        has_letter = has_letter or any(ch.isalpha() for ch in p)
    return counts


@dataclass
class Chunk:
    """One synthesized sentence: where it starts in the output and its phonemes."""

    start: float
    end: float
    phonemes: list[str]


def word_timings(words: list[str], chunks: list[Chunk], duration: float) -> list[dict[str, Any]]:
    """Approximate word timings.

    When espeak produced one phoneme group per text word (the usual case), each sentence's time is
    split between its words by phoneme count; otherwise (numbers read as several words, symbols)
    the whole duration is split by character count. Good enough for karaoke captions on a dub;
    not forced alignment.
    """
    if not words:
        return []
    groups = [_phoneme_words(c.phonemes) for c in chunks]
    out: list[dict[str, Any]] = []
    if chunks and sum(len(g) for g in groups) == len(words):
        i = 0
        for chunk, counts in zip(chunks, groups):
            total = sum(counts) or 1
            t = chunk.start
            span = chunk.end - chunk.start
            for n in counts:
                end = t + span * n / total
                out.append({"text": words[i], "start": round(t, 3), "end": round(end, 3)})
                t = end
                i += 1
        return out
    weights = [max(1, len(w)) for w in words]
    total = sum(weights)
    t = 0.0
    for w, n in zip(words, weights):
        end = t + duration * n / total
        out.append({"text": w, "start": round(t, 3), "end": round(end, 3)})
        t = end
    return out


@dataclass
class SynthesisResult:
    pcm: bytes  # 16-bit little-endian mono
    sample_rate: int
    voice: str
    model: str
    words: list[dict[str, Any]] = field(default_factory=list)

    @property
    def duration(self) -> float:
        return len(self.pcm) / 2 / self.sample_rate if self.sample_rate else 0.0

    def wav(self) -> bytes:
        buf = io.BytesIO()
        with wave.open(buf, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(self.sample_rate)
            w.writeframes(self.pcm)
        return buf.getvalue()


class Synthesizer(Protocol):
    def info(self) -> dict[str, Any]: ...

    def voices(self, language: str | None = None) -> list[dict[str, Any]]: ...

    def synthesize(self, text: str, *, language: str, voice: str | None, speed: float) -> SynthesisResult: ...


VoiceLoader = Callable[[Path, bool], Any]


def _load_piper_voice(model_path: Path, use_cuda: bool) -> Any:
    from piper import PiperVoice  # imported lazily: tests run without onnxruntime models

    return PiperVoice.load(model_path, use_cuda=use_cuda)


def _synthesis_config(**kwargs: Any) -> Any:
    try:
        from piper import SynthesisConfig
    except ImportError:  # pragma: no cover - piper is a runtime dependency
        return SimpleNamespace(normalize_audio=True, volume=1.0, noise_scale=None, noise_w_scale=None, **kwargs)
    return SynthesisConfig(**kwargs)


class PiperSynthesizer:
    """Loads Piper voices on demand (LRU of `cache_voices` models) and synthesizes WAV + timings."""

    def __init__(self, settings: Settings, loader: VoiceLoader | None = None) -> None:
        self.settings = settings
        self._loader = loader or _load_piper_voice
        self._cache: OrderedDict[str, Any] = OrderedDict()
        self._lock = threading.Lock()

    # -- catalog -------------------------------------------------------------------------------

    def model_path(self, model: str) -> Path:
        return Path(self.settings.voices_dir) / f"{model}.onnx"

    def installed(self, model: str) -> bool:
        path = self.model_path(model)
        return path.is_file() and Path(f"{path}.json").is_file()

    def voices(self, language: str | None = None) -> list[dict[str, Any]]:
        out = []
        for v in CATALOG:
            if language and v.language != language:
                continue
            ref = self.settings.voice_map[v.id]
            out.append(
                {
                    "id": v.id,
                    "nameFa": v.name_fa,
                    "language": v.language,
                    "gender": v.gender,
                    "model": ref,
                    "installed": self.installed(parse_model_ref(ref)[0]),
                }
            )
        return out

    def info(self) -> dict[str, Any]:
        models = {parse_model_ref(ref)[0] for ref in self.settings.voice_map.values()}
        return {
            "engine": "piper",
            "device": "cuda" if self.settings.use_cuda else "cpu",
            "voices_installed": sum(1 for v in self.voices() if v["installed"]),
            "voices_total": len(CATALOG),
            "models_missing": sorted(m for m in models if not self.installed(m)),
            "loaded": list(self._cache),
        }

    # -- loading -------------------------------------------------------------------------------

    def _voice(self, model: str) -> Any:
        with self._lock:
            if model in self._cache:
                self._cache.move_to_end(model)
                return self._cache[model]
        if not self.installed(model):
            raise VoiceNotInstalled(f"voice model '{model}' is not installed in {self.settings.voices_dir}")
        loaded = self._loader(self.model_path(model), self.settings.use_cuda)
        with self._lock:
            self._cache[model] = loaded
            self._cache.move_to_end(model)
            while len(self._cache) > self.settings.cache_voices:
                evicted, _ = self._cache.popitem(last=False)
                log.info("unloaded voice model %s", evicted)
        return loaded

    def warmup(self, voice_ids: Iterable[str] | None = None) -> None:
        for vid in voice_ids if voice_ids is not None else self.settings.preload:
            self._voice(parse_model_ref(self.settings.voice_map[vid])[0])

    # -- synthesis -----------------------------------------------------------------------------

    def resolve(self, language: str, voice: str | None) -> tuple[str, str, int | None]:
        vid = voice or default_voice(language)
        entry = BY_ID.get(vid or "")
        if not entry:
            raise UnknownVoice(f"unknown voice '{voice}'")
        if entry.language != language:
            raise UnknownVoice(f"voice '{entry.id}' speaks '{entry.language}', not '{language}'")
        model, speaker = parse_model_ref(self.settings.voice_map[entry.id])
        return entry.id, model, speaker

    def synthesize(self, text: str, *, language: str, voice: str | None, speed: float) -> SynthesisResult:
        vid, model, speaker = self.resolve(language, voice)
        piper_voice = self._voice(model)
        base = getattr(getattr(piper_voice, "config", None), "length_scale", None) or 1.0
        cfg = _synthesis_config(speaker_id=speaker, length_scale=base / max(0.25, speed))
        sample_rate = 0
        pcm = bytearray()
        chunks: list[Chunk] = []
        for chunk in piper_voice.synthesize(text, syn_config=cfg):
            if chunk.sample_channels != 1 or chunk.sample_width != 2:
                raise RuntimeError("unexpected Piper audio format")
            if sample_rate and chunk.sample_rate != sample_rate:
                raise RuntimeError("Piper changed sample rate between sentences")
            sample_rate = chunk.sample_rate
            if pcm and self.settings.sentence_silence > 0:
                pcm += b"\x00\x00" * int(sample_rate * self.settings.sentence_silence)
            start = len(pcm) / 2 / sample_rate
            pcm += chunk.audio_int16_bytes
            chunks.append(Chunk(start=start, end=len(pcm) / 2 / sample_rate, phonemes=list(chunk.phonemes)))
        if not pcm:
            raise ValueError("nothing to synthesize")
        result = SynthesisResult(pcm=bytes(pcm), sample_rate=sample_rate, voice=vid, model=f"piper:{model}")
        result.words = word_timings(text_words(text), chunks, result.duration)
        return result
