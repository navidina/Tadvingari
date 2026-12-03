from __future__ import annotations

import base64
import io
import wave
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.model import PiperSynthesizer, SynthesisResult
from tests.conftest import FakePiperVoice


def client(voices_dir: Path, **settings: Any) -> tuple[TestClient, list[FakePiperVoice]]:
    loaded: list[FakePiperVoice] = []

    def loader(path: Path, use_cuda: bool) -> FakePiperVoice:
        v = FakePiperVoice(path)
        loaded.append(v)
        return v

    s = Settings(voices_dir=str(voices_dir), **settings)
    return TestClient(create_app(s, synthesizer=PiperSynthesizer(s, loader=loader))), loaded


# What packages/ai HttpTtsProvider sends.
PROVIDER_HEADERS = {"accept": "audio/wav, application/json"}


def test_health_and_voices(voices_dir: Path) -> None:
    c, _ = client(voices_dir)
    for path in ("/health", "/healthz"):
        body = c.get(path).json()
        assert body["ok"] is True and body["engine"] == "piper" and body["voices_total"] == 9
    fa = c.get("/voices", params={"language": "fa"}).json()["voices"]
    assert [v["id"] for v in fa] == ["fa-mina", "fa-arash", "fa-sara", "fa-dariush", "fa-nava"]
    assert fa[0] == {"id": "fa-mina", "nameFa": "مینا", "language": "fa", "gender": "female", "model": "fa_IR-gyro-medium", "installed": True}


def test_synthesize_provider_contract_json(voices_dir: Path) -> None:
    c, loaded = client(voices_dir)
    r = c.post(
        "/synthesize",
        headers=PROVIDER_HEADERS,
        json={"text": "‏سلام دوستان. امروز تخفیف", "language": "fa", "voice": "fa-arash", "speed": 1, "format": "wav", "model": "http-tts"},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["mime"] == "audio/wav" and body["model"] == "piper:fa_IR-amir-medium" and body["voice"] == "fa-arash"
    wav = base64.b64decode(body["audio_base64"])
    with wave.open(io.BytesIO(wav)) as w:
        assert abs(w.getnframes() / w.getframerate() - body["duration"]) < 1e-3
    assert [w["text"] for w in body["words"]] == ["سلام", "دوستان.", "امروز", "تخفیف"]
    assert loaded[0].calls[0]["text"] == "سلام دوستان. امروز تخفیف"  # bidi mark stripped


def test_synthesize_raw_wav_when_configured_or_asked(voices_dir: Path) -> None:
    c, _ = client(voices_dir, response="audio")
    r = c.post("/synthesize", headers=PROVIDER_HEADERS, json={"text": "hello there", "language": "en"})
    assert r.status_code == 200 and r.headers["content-type"] == "audio/wav"
    assert r.content[:4] == b"RIFF" and float(r.headers["x-audio-duration"]) > 0 and r.headers["x-tts-voice"] == "en-emma"
    c2, _ = client(voices_dir)
    r2 = c2.post("/synthesize", headers={"accept": "audio/wav"}, json={"text": "hello", "language": "en"})
    assert r2.headers["content-type"] == "audio/wav"
    assert c2.post("/synthesize", headers={"accept": "text/plain"}, json={"text": "hello", "language": "en"}).status_code == 406


def test_speed_is_clamped_like_the_client(voices_dir: Path) -> None:
    c, loaded = client(voices_dir)
    assert c.post("/synthesize", json={"text": "سلام", "speed": 3.5}).status_code == 200
    assert loaded[0].calls[0]["length_scale"] == 0.5


def test_validation_errors(voices_dir: Path) -> None:
    c, _ = client(voices_dir, max_chars=20)
    cases = [
        ({"text": "سلام", "language": "de"}, 422),
        ({"text": "سلام", "format": "mp3"}, 422),
        ({"text": "‏ ‎"}, 422),
        ({"text": ""}, 422),
        ({"text": "سلام", "speed": 0}, 422),
        ({"text": "سلام", "voice": "en-emma"}, 422),
        ({"text": "سلام", "voice": "fa-ghost"}, 422),
        ({"text": "سلام" * 10}, 413),
        ({"text": "سلام", "voice": "fa-dariush"}, 503),  # model not installed
    ]
    for payload, status in cases:
        r = c.post("/synthesize", json=payload)
        assert r.status_code == status, (payload, r.status_code, r.text)


def test_bearer_token(voices_dir: Path) -> None:
    c, _ = client(voices_dir, api_key="s3cret")
    assert c.get("/health").status_code == 200  # probes stay open
    assert c.get("/voices").status_code == 401
    assert c.post("/synthesize", json={"text": "سلام"}).status_code == 401
    assert c.post("/synthesize", json={"text": "سلام"}, headers={"authorization": "Bearer nope"}).status_code == 401
    assert c.post("/synthesize", json={"text": "سلام"}, headers={"authorization": "Bearer s3cret"}).status_code == 200


def test_preload_and_engine_errors(voices_dir: Path) -> None:
    class Broken:
        warmed = False

        def info(self) -> dict[str, Any]:
            return {"engine": "broken"}

        def voices(self, language: str | None = None) -> list[dict[str, Any]]:
            return []

        def warmup(self) -> None:
            Broken.warmed = True
            raise RuntimeError("model missing")

        def synthesize(self, text: str, **kw: Any) -> SynthesisResult:
            raise RuntimeError("onnx exploded")

    with TestClient(create_app(Settings(voices_dir=str(voices_dir), preload=("fa-mina",)), synthesizer=Broken())) as c:
        assert Broken.warmed and c.get("/health").json()["ok"] is True
        assert c.post("/synthesize", json={"text": "سلام"}).status_code == 500


def test_preload_loads_voices(voices_dir: Path) -> None:
    c, loaded = client(voices_dir, preload=("fa-mina", "fa-arash"))
    with c:
        assert {p.path.name for p in loaded} == {"fa_IR-gyro-medium.onnx", "fa_IR-amir-medium.onnx"}
        assert sorted(c.get("/health").json()["loaded"]) == ["fa_IR-amir-medium", "fa_IR-gyro-medium"]
