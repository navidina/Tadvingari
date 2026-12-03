"""Voice catalog.

The ids are the ones the API offers to users (`MOCK_VOICES` in packages/ai, the default voice list
of the `http` TTS provider), so switching `TTS_PROVIDER=http` to this service changes no project
data. Each id maps to a Piper voice model (`<lang>_<REGION>-<name>-<quality>`, optionally
`#<speaker id>` for multi-speaker models). The mapping is configuration (`PIPER_VOICE_MAP`): Piper
ships few Persian voices, so ops pick the models by listening and can point two ids at one model.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class CatalogVoice:
    id: str
    name_fa: str
    language: str
    gender: str
    default_model: str


CATALOG: tuple[CatalogVoice, ...] = (
    CatalogVoice("fa-mina", "مینا", "fa", "female", "fa_IR-gyro-medium"),
    CatalogVoice("fa-arash", "آرش", "fa", "male", "fa_IR-amir-medium"),
    CatalogVoice("fa-sara", "سارا", "fa", "female", "fa_IR-gyro-medium"),
    CatalogVoice("fa-dariush", "داریوش", "fa", "male", "fa_IR-reza_ibrahim-medium"),
    CatalogVoice("fa-nava", "نوا", "fa", "neutral", "fa_IR-ganji-medium"),
    CatalogVoice("en-emma", "اِما (انگلیسی)", "en", "female", "en_US-amy-medium"),
    CatalogVoice("en-james", "جیمز (انگلیسی)", "en", "male", "en_US-ryan-medium"),
    CatalogVoice("ar-layla", "لیلا (عربی)", "ar", "female", "ar_JO-kareem-medium"),
    CatalogVoice("ar-omar", "عمر (عربی)", "ar", "male", "ar_JO-kareem-medium"),
)

BY_ID: dict[str, CatalogVoice] = {v.id: v for v in CATALOG}

LANGUAGES: tuple[str, ...] = ("fa", "en", "ar")


def default_voice(language: str) -> str | None:
    """First catalog voice of a language (the same default the API client picks)."""
    return next((v.id for v in CATALOG if v.language == language), None)


def parse_model_ref(ref: str) -> tuple[str, int | None]:
    """`fa_IR-amir-medium#2` → ("fa_IR-amir-medium", 2); no `#` → speaker None."""
    name, sep, speaker = ref.strip().partition("#")
    if not sep:
        return name, None
    try:
        return name, int(speaker)
    except ValueError as exc:
        raise ValueError(f"invalid speaker id in voice model '{ref}'") from exc
