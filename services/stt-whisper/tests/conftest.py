from __future__ import annotations

import io
import math
import struct
import wave

import pytest


def make_wav(seconds: float = 1.0, rate: int = 16000) -> bytes:
    """Mono 16-bit WAV with a 220 Hz tone (generated, so no binary fixtures are committed)."""
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        frames = b"".join(
            struct.pack("<h", int(8000 * math.sin(2 * math.pi * 220 * i / rate))) for i in range(int(seconds * rate))
        )
        w.writeframes(frames)
    return buf.getvalue()


@pytest.fixture()
def wav_bytes() -> bytes:
    return make_wav()
