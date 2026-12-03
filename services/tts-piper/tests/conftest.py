from __future__ import annotations

import math
import struct
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterator

import pytest


@dataclass
class FakeChunk:
    """Shape of piper.AudioChunk that the service reads."""

    sample_rate: int
    phonemes: list[str]
    audio_int16_bytes: bytes
    sample_width: int = 2
    sample_channels: int = 1


@dataclass
class FakePiperVoice:
    """Stands in for piper.PiperVoice: one chunk per sentence, 0.1 s of tone per phoneme."""

    path: Path
    sample_rate: int = 16000
    config: Any = field(default_factory=lambda: type("Cfg", (), {"length_scale": 1.0})())
    calls: list[dict[str, Any]] = field(default_factory=list)

    def synthesize(self, text: str, syn_config: Any = None) -> Iterator[FakeChunk]:
        self.calls.append({"text": text, "length_scale": syn_config.length_scale, "speaker_id": syn_config.speaker_id})
        for sentence in [s for s in text.replace("!", ".").split(".") if s.strip()]:
            phonemes: list[str] = []
            for i, word in enumerate(sentence.split()):
                if i:
                    phonemes.append(" ")
                phonemes.extend("a" * len(word))
            phonemes.append(".")
            n = int(len(phonemes) * 0.1 * self.sample_rate * syn_config.length_scale)
            pcm = b"".join(struct.pack("<h", int(6000 * math.sin(2 * math.pi * 220 * i / self.sample_rate))) for i in range(n))
            yield FakeChunk(sample_rate=self.sample_rate, phonemes=phonemes, audio_int16_bytes=pcm)


def install_voice(voices_dir: Path, model: str) -> None:
    (voices_dir / f"{model}.onnx").write_bytes(b"onnx")
    (voices_dir / f"{model}.onnx.json").write_text("{}")


@pytest.fixture()
def voices_dir(tmp_path: Path) -> Path:
    for model in ("fa_IR-gyro-medium", "fa_IR-amir-medium", "en_US-amy-medium"):
        install_voice(tmp_path, model)
    return tmp_path
