from __future__ import annotations

import threading
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


class FakeTranscriber:
    model_name = "fake-large"

    def __init__(self, error: Exception | None = None) -> None:
        self.calls: list[dict[str, Any]] = []
        self.error = error
        self.seen_bytes: bytes = b""
        self.warmed = False

    def info(self) -> dict[str, Any]:
        return {"model": self.model_name, "device": "cpu", "compute_type": "int8", "loaded": True}

    def warmup(self) -> None:
        self.warmed = True

    def transcribe(self, audio_path: str, **kwargs: Any) -> dict[str, Any]:
        with open(audio_path, "rb") as f:
            self.seen_bytes = f.read()
        self.calls.append({"path": audio_path, **kwargs})
        if self.error:
            raise self.error
        return {
            "language": kwargs["language"] or "fa",
            "duration": 1.0,
            "model": self.model_name,
            "text": "سلام",
            "words": [{"text": "سلام", "start": 0.0, "end": 0.5, "probability": 0.9, "confidence": 0.9}],
            "segments": [{"id": 0, "start": 0.0, "end": 0.5, "text": "سلام", "words": []}],
        }


def client(fake: FakeTranscriber | None = None, **settings: Any) -> tuple[TestClient, FakeTranscriber]:
    fake = fake or FakeTranscriber()
    return TestClient(create_app(Settings(**settings), transcriber=fake)), fake


def test_health_endpoints() -> None:
    c, _ = client()
    for path in ("/health", "/healthz"):
        r = c.get(path)
        assert r.status_code == 200
        body = r.json()
        assert body["ok"] is True and body["model"] == "fake-large" and body["device"] == "cpu"


def test_transcribe_multipart_defaults(wav_bytes: bytes) -> None:
    c, fake = client()
    r = c.post("/transcribe", files={"file": ("clip.wav", wav_bytes, "audio/wav")})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["words"][0] == {"text": "سلام", "start": 0.0, "end": 0.5, "probability": 0.9, "confidence": 0.9}
    assert body["language"] == "fa" and body["duration"] == 1.0
    call = fake.calls[0]
    assert call["language"] == "fa" and call["vad"] is True and call["word_timestamps"] is True and call["initial_prompt"] is None
    assert call["path"].endswith(".wav")
    assert fake.seen_bytes == wav_bytes


def test_transcribe_form_fields(wav_bytes: bytes) -> None:
    c, fake = client()
    r = c.post(
        "/transcribe",
        files={"file": ("a.mp3", wav_bytes, "audio/mpeg")},
        data={"language": "auto", "vad": "false", "word_timestamps": "0", "initial_prompt": "تدوین‌گر، ویدیو"},
    )
    assert r.status_code == 200
    call = fake.calls[0]
    assert call["language"] is None and call["vad"] is False and call["word_timestamps"] is False
    assert call["initial_prompt"] == "تدوین‌گر، ویدیو"


@pytest.mark.parametrize(
    ("data", "status"),
    [({"language": "xx"}, 422), ({"initial_prompt": "x" * 1001}, 422)],
)
def test_transcribe_validation(wav_bytes: bytes, data: dict[str, str], status: int) -> None:
    c, fake = client()
    r = c.post("/transcribe", files={"file": ("a.wav", wav_bytes, "audio/wav")}, data=data)
    assert r.status_code == status
    assert fake.calls == []


def test_transcribe_requires_file_and_rejects_empty() -> None:
    c, _ = client()
    assert c.post("/transcribe", data={"language": "fa"}).status_code == 422
    r = c.post("/transcribe", files={"file": ("a.wav", b"", "audio/wav")})
    assert r.status_code == 422 and "empty" in r.json()["detail"]


def test_transcribe_size_limit() -> None:
    c, fake = client(max_upload_mb=1)
    r = c.post("/transcribe", files={"file": ("big.wav", b"\0" * (1024 * 1024 + 1), "audio/wav")})
    assert r.status_code == 413
    assert fake.calls == []


def test_decode_errors_are_client_errors(wav_bytes: bytes) -> None:
    c, _ = client(FakeTranscriber(error=ValueError("Invalid data found when processing input")))
    r = c.post("/transcribe", files={"file": ("a.wav", wav_bytes, "audio/wav")})
    assert r.status_code == 422
    c2, _ = client(FakeTranscriber(error=RuntimeError("CUDA out of memory")))
    r2 = c2.post("/transcribe", files={"file": ("a.wav", wav_bytes, "audio/wav")})
    assert r2.status_code == 500 and r2.json()["detail"] == "transcription failed"


def test_bearer_auth(wav_bytes: bytes) -> None:
    c, _ = client(api_key="s3cret")
    assert c.post("/transcribe", files={"file": ("a.wav", wav_bytes, "audio/wav")}).status_code == 401
    bad = c.post("/transcribe", files={"file": ("a.wav", wav_bytes, "audio/wav")}, headers={"authorization": "Bearer nope"})
    assert bad.status_code == 401
    ok = c.post("/transcribe", files={"file": ("a.wav", wav_bytes, "audio/wav")}, headers={"authorization": "Bearer s3cret"})
    assert ok.status_code == 200
    assert c.get("/health").status_code == 200  # health stays open for orchestrators


def test_temp_files_are_removed(wav_bytes: bytes) -> None:
    import os

    c, fake = client()
    c.post("/transcribe", files={"file": ("a.wav", wav_bytes, "audio/wav")})
    assert not os.path.exists(fake.calls[0]["path"])


def test_preload_runs_warmup_on_startup() -> None:
    fake = FakeTranscriber()
    with TestClient(create_app(Settings(preload=True), transcriber=fake)):
        assert fake.warmed is True


def test_concurrency_gate_serializes_model_calls(wav_bytes: bytes) -> None:
    active = 0
    peak = 0
    lock = threading.Lock()

    class Slow(FakeTranscriber):
        def transcribe(self, audio_path: str, **kwargs: Any) -> dict[str, Any]:
            nonlocal active, peak
            with lock:
                active += 1
                peak = max(peak, active)
            import time

            time.sleep(0.05)
            with lock:
                active -= 1
            return super().transcribe(audio_path, **kwargs)

    c, _ = client(Slow(), concurrency=1)
    threads = [threading.Thread(target=lambda: c.post("/transcribe", files={"file": ("a.wav", wav_bytes, "audio/wav")})) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert peak == 1
