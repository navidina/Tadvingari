from __future__ import annotations

import pytest

from app.config import Settings, parse_voice_map
from app.voices import CATALOG, default_voice, parse_model_ref


def test_defaults_cover_the_api_voice_ids() -> None:
    s = Settings.from_env({})
    assert set(s.voice_map) == {v.id for v in CATALOG}
    assert {"fa-mina", "fa-arash", "fa-sara", "fa-dariush", "fa-nava", "en-emma", "en-james", "ar-layla", "ar-omar"} == set(s.voice_map)
    assert s.port == 8002 and s.response == "json" and s.preload == () and s.api_key is None
    assert default_voice("fa") == "fa-mina" and default_voice("en") == "en-emma" and default_voice("xx") is None


def test_env_overrides() -> None:
    s = Settings.from_env(
        {
            "PIPER_VOICES_DIR": "/data/voices",
            "PIPER_VOICE_MAP": "fa-sara=fa_IR-ganji_adabi-medium, fa-nava=fa_IR-multi-medium#3",
            "PIPER_PRELOAD": "fa-mina,fa-sara",
            "PIPER_SENTENCE_SILENCE": "9",
            "PIPER_RESPONSE": "AUDIO",
            "TTS_API_KEY": "k",
            "PIPER_CONCURRENCY": "0",
        }
    )
    assert s.voices_dir == "/data/voices"
    assert s.voice_map["fa-sara"] == "fa_IR-ganji_adabi-medium"
    assert parse_model_ref(s.voice_map["fa-nava"]) == ("fa_IR-multi-medium", 3)
    assert s.voice_map["fa-mina"] == "fa_IR-gyro-medium"
    assert s.preload == ("fa-mina", "fa-sara")
    assert s.sentence_silence == 2.0 and s.response == "audio" and s.api_key == "k" and s.concurrency == 1
    assert Settings.from_env({"PIPER_PRELOAD": "all"}).preload == tuple(v.id for v in CATALOG)


@pytest.mark.parametrize(
    "raw",
    ["fa-unknown=fa_IR-amir-medium", "fa-mina", "fa-mina=../../etc/passwd", "fa-mina=fa_IR-amir-medium#x", "fa-mina=.hidden"],
)
def test_bad_voice_map_fails_fast(raw: str) -> None:
    with pytest.raises(ValueError):
        parse_voice_map(raw)


def test_bad_preload_and_response_fail_fast() -> None:
    with pytest.raises(ValueError):
        Settings.from_env({"PIPER_PRELOAD": "fa-nobody"})
    with pytest.raises(ValueError):
        Settings.from_env({"PIPER_RESPONSE": "mp3"})
