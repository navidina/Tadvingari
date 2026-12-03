"""faster-whisper loader and result conversion.

`WhisperTranscriber` loads the model lazily (first request or `WHISPER_PRELOAD=true`) so the
service starts fast and health checks work while weights download. Conversion from
faster-whisper's Segment/Word objects to the JSON contract lives in `convert_result` so it can
be unit-tested without the model.
"""

from __future__ import annotations

import logging
import threading
from typing import Any, Iterable, Protocol

from .config import Settings

log = logging.getLogger("stt-whisper")


class Transcriber(Protocol):
    """Anything that turns an audio file into the service's JSON result."""

    model_name: str

    def info(self) -> dict[str, Any]: ...

    def transcribe(
        self,
        audio_path: str,
        *,
        language: str | None,
        vad: bool,
        word_timestamps: bool,
        initial_prompt: str | None,
    ) -> dict[str, Any]: ...


def _r(x: float | None) -> float:
    return round(float(x or 0.0), 3)


def convert_result(segments: Iterable[Any], info: Any, model_name: str) -> dict[str, Any]:
    """Convert faster-whisper output into `{language, duration, model, words, segments}`.

    Words keep their leading-space-free text; timings are monotonic within the file and
    clamped to their segment. Segments without word timestamps still carry their text.
    """
    out_segments: list[dict[str, Any]] = []
    all_words: list[dict[str, Any]] = []
    last_end = 0.0
    for seg in segments:
        seg_start, seg_end = _r(seg.start), _r(seg.end)
        words: list[dict[str, Any]] = []
        for w in getattr(seg, "words", None) or []:
            text = (w.word or "").strip()
            if not text:
                continue
            start = max(_r(w.start), last_end, seg_start)
            end = min(max(_r(w.end), start), max(seg_end, start))
            prob = round(float(w.probability if w.probability is not None else 1.0), 4)
            word = {"text": text, "start": start, "end": end, "probability": prob, "confidence": prob}
            words.append(word)
            last_end = end
        all_words.extend(words)
        out_segments.append(
            {
                "id": int(getattr(seg, "id", len(out_segments))),
                "start": seg_start,
                "end": seg_end,
                "text": (seg.text or "").strip(),
                "avg_logprob": round(float(getattr(seg, "avg_logprob", 0.0) or 0.0), 4),
                "no_speech_prob": round(float(getattr(seg, "no_speech_prob", 0.0) or 0.0), 4),
                "words": words,
            }
        )
    return {
        "language": getattr(info, "language", None) or "fa",
        "language_probability": round(float(getattr(info, "language_probability", 0.0) or 0.0), 4),
        "duration": _r(getattr(info, "duration", None) or (out_segments[-1]["end"] if out_segments else 0.0)),
        "model": model_name,
        "text": " ".join(s["text"] for s in out_segments if s["text"]),
        "words": all_words,
        "segments": out_segments,
    }


def _detect_device(requested: str) -> str:
    if requested in ("cuda", "cpu"):
        return requested
    try:
        import ctranslate2  # type: ignore[import-not-found]

        return "cuda" if ctranslate2.get_cuda_device_count() > 0 else "cpu"
    except Exception:  # pragma: no cover - depends on the runtime
        return "cpu"


class WhisperTranscriber:
    """Thread-safe lazy wrapper around `faster_whisper.WhisperModel`."""

    def __init__(self, settings: Settings, model_factory: Any | None = None) -> None:
        self.settings = settings
        self.model_name = settings.model
        self.device = _detect_device(settings.device)
        self.compute_type = settings.resolved_compute_type(self.device)
        self._factory = model_factory
        self._model: Any | None = None
        self._lock = threading.Lock()
        self.load_error: str | None = None

    def _load(self) -> Any:
        with self._lock:
            if self._model is None:
                factory = self._factory
                if factory is None:
                    from faster_whisper import WhisperModel  # heavy import, only when needed

                    factory = WhisperModel
                log.info("loading whisper model %s on %s (%s)", self.model_name, self.device, self.compute_type)
                try:
                    self._model = factory(
                        self.model_name,
                        device=self.device,
                        compute_type=self.compute_type,
                        cpu_threads=self.settings.cpu_threads,
                        num_workers=self.settings.num_workers,
                        download_root=self.settings.model_dir,
                        local_files_only=self.settings.local_files_only,
                    )
                    self.load_error = None
                except Exception as exc:
                    self.load_error = str(exc)
                    raise
            return self._model

    @property
    def loaded(self) -> bool:
        return self._model is not None

    def info(self) -> dict[str, Any]:
        return {
            "model": self.model_name,
            "device": self.device,
            "compute_type": self.compute_type,
            "loaded": self.loaded,
            **({"load_error": self.load_error} if self.load_error else {}),
        }

    def warmup(self) -> None:
        self._load()

    def transcribe(
        self,
        audio_path: str,
        *,
        language: str | None,
        vad: bool,
        word_timestamps: bool,
        initial_prompt: str | None,
    ) -> dict[str, Any]:
        model = self._load()
        segments, info = model.transcribe(
            audio_path,
            language=language,
            task="transcribe",
            beam_size=self.settings.beam_size,
            word_timestamps=word_timestamps,
            vad_filter=vad,
            vad_parameters={"min_silence_duration_ms": 500, "speech_pad_ms": 200} if vad else None,
            initial_prompt=initial_prompt or None,
            # Persian long-form: avoids repetition loops carried across windows
            condition_on_previous_text=False,
        )
        # `segments` is a lazy generator; iterating runs the decoding.
        return convert_result(list(segments), info, self.model_name)
