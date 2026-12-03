from __future__ import annotations

import io
import wave
from pathlib import Path

import pytest

from app.config import Settings, parse_voice_map
from app.model import Chunk, PiperSynthesizer, UnknownVoice, VoiceNotInstalled, normalize_text, text_words, word_timings
from tests.conftest import FakePiperVoice


def synth(voices_dir: Path, **kw: object) -> tuple[PiperSynthesizer, list[FakePiperVoice]]:
    loaded: list[FakePiperVoice] = []

    def loader(path: Path, use_cuda: bool) -> FakePiperVoice:
        v = FakePiperVoice(path)
        loaded.append(v)
        return v

    return PiperSynthesizer(Settings(voices_dir=str(voices_dir), **kw), loader=loader), loaded  # type: ignore[arg-type]


def test_normalize_text_keeps_zwnj_and_drops_invisible_noise() -> None:
    raw = "‏سلام‎  دوستان،   امروزـ تخفیف مي‌گيريد ك\n\n ۲۰٪"
    out = normalize_text(raw, "fa")
    assert out == "سلام دوستان، امروز تخفیف می‌گیرید ک\n۲۰٪"
    assert normalize_text("  hi ‏ there ", "en") == "hi there"
    assert text_words("سلام ، دوستان — می‌گیرید ۲۰٪ !") == ["سلام", "دوستان", "می‌گیرید", "۲۰٪"]


def test_word_timings_follow_sentences_when_phonemes_line_up() -> None:
    chunks = [Chunk(0.0, 1.0, list("aaa") + [" "] + list("a") + ["."]), Chunk(1.2, 2.0, list("aa") + ["."])]
    words = word_timings(["one", "x", "two"], chunks, 2.0)
    assert words == [
        {"text": "one", "start": 0.0, "end": 0.6},  # 3 of 5 phonemes ("." counts with "x")
        {"text": "x", "start": 0.6, "end": 1.0},
        {"text": "two", "start": 1.2, "end": 2.0},
    ]
    # espeak read "20" as two words: fall back to splitting the whole duration by characters
    fallback = word_timings(["ab", "cd"], [Chunk(0.0, 1.0, list("aa") + [" "] + list("a") + [" "] + list("a"))], 1.0)
    assert fallback == [{"text": "ab", "start": 0.0, "end": 0.5}, {"text": "cd", "start": 0.5, "end": 1.0}]
    assert word_timings([], chunks, 2.0) == []


def test_synthesize_joins_sentences_with_silence_and_applies_speed(voices_dir: Path) -> None:
    s, loaded = synth(voices_dir, sentence_silence=0.5)
    r = s.synthesize("سلام دوستان. امروز تخفیف", language="fa", voice=None, speed=2.0)
    assert r.voice == "fa-mina" and r.model == "piper:fa_IR-gyro-medium" and r.sample_rate == 16000
    # (4+1+6+1) phonemes at 0.1 s * length_scale 0.5, then 0.5 s of silence, then (5+1+5+1) phonemes
    assert r.duration == pytest.approx(0.6 + 0.5 + 0.6, abs=1e-3)
    assert [w["text"] for w in r.words] == ["سلام", "دوستان.", "امروز", "تخفیف"]
    assert r.words[2]["start"] == pytest.approx(1.1, abs=1e-3)
    assert r.words[-1]["end"] == pytest.approx(r.duration, abs=1e-3)
    assert loaded[0].calls[0]["length_scale"] == 0.5 and loaded[0].calls[0]["speaker_id"] is None
    with wave.open(io.BytesIO(r.wav())) as w:
        assert (w.getnchannels(), w.getsampwidth(), w.getframerate()) == (1, 2, 16000)
        assert w.getnframes() == len(r.pcm) // 2


def test_voice_resolution_cache_and_speakers(voices_dir: Path) -> None:
    s, loaded = synth(voices_dir, cache_voices=1, voice_map=parse_voice_map("fa-sara=fa_IR-gyro-medium#2"))
    s.synthesize("سلام", language="fa", voice="fa-sara", speed=1)
    s.synthesize("سلام", language="fa", voice="fa-mina", speed=1)
    assert len(loaded) == 1  # fa-mina and fa-sara share one model file
    assert loaded[0].calls[0]["speaker_id"] == 2 and loaded[0].calls[1]["speaker_id"] is None
    s.synthesize("hello", language="en", voice="en-emma", speed=1)
    s.synthesize("سلام", language="fa", voice="fa-mina", speed=1)
    assert len(loaded) == 3  # LRU of one model: gyro was evicted by amy, then reloaded
    with pytest.raises(UnknownVoice):
        s.synthesize("hi", language="en", voice="fa-mina", speed=1)
    with pytest.raises(UnknownVoice):
        s.synthesize("hi", language="fa", voice="fa-nobody", speed=1)
    with pytest.raises(VoiceNotInstalled):
        s.synthesize("سلام", language="fa", voice="fa-dariush", speed=1)


def test_voice_listing_reports_installed_models(voices_dir: Path) -> None:
    s, _ = synth(voices_dir)
    fa = {v["id"]: v for v in s.voices("fa")}
    assert set(fa) == {"fa-mina", "fa-arash", "fa-sara", "fa-dariush", "fa-nava"}
    assert fa["fa-mina"]["installed"] and fa["fa-arash"]["installed"] and not fa["fa-dariush"]["installed"]
    info = s.info()
    assert info["engine"] == "piper" and info["voices_installed"] == 4  # mina + sara (one model), arash, emma
    assert "fa_IR-reza_ibrahim-medium" in info["models_missing"]


def test_real_espeak_phonemes_line_up_with_persian_words() -> None:
    """Piper's bundled espeak-ng: ZWNJ words stay one word, Persian digits are read."""
    phonemize = pytest.importorskip("piper.phonemize_espeak")
    voice_mod = pytest.importorskip("piper.voice")
    text = normalize_text("سلام دوستان. امروز تخفیف می‌گیرید!", "fa")
    sentences = phonemize.EspeakPhonemizer(voice_mod.ESPEAK_DATA_DIR).phonemize("fa", text)
    chunks = [Chunk(float(i), float(i) + 1, p) for i, p in enumerate(sentences)]
    words = word_timings(text_words(text), chunks, float(len(chunks)))
    assert [w["text"] for w in words] == ["سلام", "دوستان.", "امروز", "تخفیف", "می‌گیرید!"]
    assert words[2]["start"] == 1.0  # second sentence starts with its chunk
    digits = phonemize.EspeakPhonemizer(voice_mod.ESPEAK_DATA_DIR).phonemize("fa", "۲۰ درصد")
    assert sum(1 for p in digits[0] if p.isalpha()) > 5
