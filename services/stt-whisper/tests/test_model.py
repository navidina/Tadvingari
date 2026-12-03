from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import pytest

from app.config import Settings
from app.model import WhisperTranscriber, convert_result


@dataclass
class W:
    start: float
    end: float
    word: str
    probability: float | None = 0.9


@dataclass
class S:
    id: int
    start: float
    end: float
    text: str
    words: list[W] | None = field(default_factory=list)
    avg_logprob: float = -0.2
    no_speech_prob: float = 0.01


@dataclass
class Info:
    language: str = "fa"
    language_probability: float = 0.98
    duration: float = 4.0


def test_convert_result_strips_words_and_keeps_timings_monotonic() -> None:
    segs = [
        S(0, 0.0, 1.5, " سلام به همه", [W(0.0, 0.4, " سلام"), W(0.35, 0.7, " به"), W(0.7, 1.6, " همه", None), W(1.0, 1.1, "  ")]),
        S(1, 2.0, 3.0, " خوش آمدید ", [W(1.9, 2.5, " خوش"), W(2.5, 3.0, " آمدید")]),
        S(2, 3.0, 4.0, " بدون کلمه", None),
    ]
    out = convert_result(segs, Info(), "large-v3")
    assert out["language"] == "fa"
    assert out["duration"] == 4.0
    assert out["model"] == "large-v3"
    assert out["text"] == "سلام به همه خوش آمدید بدون کلمه"
    texts = [w["text"] for w in out["words"]]
    assert texts == ["سلام", "به", "همه", "خوش", "آمدید"]
    starts = [w["start"] for w in out["words"]]
    assert starts == sorted(starts)
    assert out["words"][1]["start"] == 0.4  # overlap fixed
    assert out["words"][2]["end"] == 1.5  # clamped to segment end
    assert out["words"][2]["probability"] == 1.0  # missing probability
    assert out["words"][3]["start"] == 2.0  # not before its segment
    assert out["segments"][2]["words"] == []
    assert out["segments"][0]["words"][0] == {"text": "سلام", "start": 0.0, "end": 0.4, "probability": 0.9, "confidence": 0.9}


def test_convert_result_empty() -> None:
    out = convert_result([], Info(duration=0.0), "small")
    assert out["words"] == [] and out["segments"] == [] and out["duration"] == 0.0


class FakeModel:
    instances: list["FakeModel"] = []

    def __init__(self, name: str, **kwargs: Any) -> None:
        self.name = name
        self.kwargs = kwargs
        self.calls: list[dict[str, Any]] = []
        FakeModel.instances.append(self)

    def transcribe(self, audio: str, **kwargs: Any):
        self.calls.append({"audio": audio, **kwargs})
        gen = (s for s in [S(0, 0.0, 1.0, " سلام", [W(0.0, 1.0, " سلام")])])
        return gen, Info(duration=1.0)


def test_whisper_transcriber_loads_lazily_with_settings() -> None:
    FakeModel.instances.clear()
    settings = Settings(model="small", device="cpu", beam_size=3, cpu_threads=2, model_dir="/models", local_files_only=True)
    t = WhisperTranscriber(settings, model_factory=FakeModel)
    assert t.info() == {"model": "small", "device": "cpu", "compute_type": "int8", "loaded": False}
    out = t.transcribe("/tmp/a.wav", language="fa", vad=True, word_timestamps=True, initial_prompt="تدوین‌گر")
    t.transcribe("/tmp/b.wav", language=None, vad=False, word_timestamps=False, initial_prompt=None)
    assert len(FakeModel.instances) == 1
    m = FakeModel.instances[0]
    assert m.name == "small"
    assert m.kwargs == {"device": "cpu", "compute_type": "int8", "cpu_threads": 2, "num_workers": 1, "download_root": "/models", "local_files_only": True}
    first, second = m.calls
    assert first["language"] == "fa" and first["beam_size"] == 3 and first["vad_filter"] is True
    assert first["word_timestamps"] is True and first["initial_prompt"] == "تدوین‌گر"
    assert first["vad_parameters"] == {"min_silence_duration_ms": 500, "speech_pad_ms": 200}
    assert first["condition_on_previous_text"] is False
    assert second["language"] is None and second["vad_filter"] is False and second["vad_parameters"] is None
    assert out["words"][0]["text"] == "سلام"
    assert t.info()["loaded"] is True


def test_whisper_transcriber_records_load_errors() -> None:
    def broken(*_a: Any, **_k: Any) -> Any:
        raise RuntimeError("no weights")

    t = WhisperTranscriber(Settings(device="cuda"), model_factory=broken)
    assert t.compute_type == "float16"
    with pytest.raises(RuntimeError):
        t.transcribe("/x.wav", language="fa", vad=True, word_timestamps=True, initial_prompt=None)
    assert t.info()["load_error"] == "no weights"


def test_settings_from_env() -> None:
    s = Settings.from_env(
        {
            "WHISPER_MODEL": "medium",
            "WHISPER_DEVICE": "CPU",
            "WHISPER_COMPUTE_TYPE": "int8_float32",
            "WHISPER_BEAM_SIZE": "0",
            "WHISPER_MAX_UPLOAD_MB": "x",
            "WHISPER_CONCURRENCY": "2",
            "WHISPER_PRELOAD": "yes",
            "PORT": "9000",
        }
    )
    assert (s.model, s.device, s.beam_size, s.max_upload_mb, s.concurrency, s.preload, s.port) == ("medium", "cpu", 1, 500, 2, True, 9000)
    assert s.resolved_compute_type("cpu") == "int8_float32"
    d = Settings.from_env({})
    assert (d.model, d.device, d.default_language, d.api_key) == ("large-v3", "auto", "fa", None)
