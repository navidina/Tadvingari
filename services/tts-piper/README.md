# tts-piper — self-hosted Persian text-to-speech

Python FastAPI service that wraps **Piper** (`piper-tts`, open-source VITS voices run with
onnxruntime, espeak-ng phonemizer bundled). It speaks the contract of the API's generic `http` TTS
provider (`HttpTtsProvider` in `packages/ai`), so pointing the app at it is configuration only:

```env
TTS_PROVIDER=http            # or "http,openai-compatible:<model>" to fall back to a vendor
TTS_BASE_URL=http://tts-piper:8002
TTS_API_KEY=<same value as the service's TTS_API_KEY, optional>
```

It removes the dependency on a foreign TTS vendor for dubbing and voice-over (roadmap risks
«قطع دسترسی به API خارجی» and the phase-3 self-hosted models item). Voice quality depends on the
Piper voices you install; listen before you launch.

## HTTP contract

`GET /health` (alias `/healthz`, never behind auth) →
`{ "ok": true, "version": "1.0.0", "engine": "piper", "device": "cpu", "voices_installed": 7,
"voices_total": 9, "models_missing": ["…"], "loaded": ["fa_IR-gyro-medium"] }`

`GET /voices?language=fa` → `{ "voices": [{ "id": "fa-mina", "nameFa": "مینا", "language": "fa",
"gender": "female", "model": "fa_IR-gyro-medium", "installed": true }, …] }`

`POST /synthesize` — JSON, exactly what `HttpTtsProvider` sends:

| field      | default        | notes                                                         |
| ---------- | -------------- | ------------------------------------------------------------- |
| `text`     | —              | ≤ `PIPER_MAX_CHARS` after normalization                       |
| `language` | `fa`           | `fa`, `en`, `ar`                                              |
| `voice`    | first of lang  | catalog id (`fa-mina`, `fa-arash`, … the ids the editor shows) |
| `speed`    | `1`            | clamped to 0.5–2 (Piper `length_scale = default / speed`)     |
| `format`   | `wav`          | only `wav`                                                    |
| `model`    | —              | ignored (the voice decides the model)                         |

Response (default, `PIPER_RESPONSE=json`, when `Accept` allows JSON):

```json
{ "audio_base64": "UklGR…", "mime": "audio/wav", "duration": 3.42, "model": "piper:fa_IR-gyro-medium",
  "voice": "fa-mina", "sample_rate": 22050,
  "words": [{ "text": "سلام", "start": 0.0, "end": 0.41 }] }
```

With `PIPER_RESPONSE=audio` (or `Accept: audio/wav` only) the body is the raw 16-bit mono WAV with
`x-audio-duration`, `x-tts-model` and `x-tts-voice` headers.

Word timings are approximate: each sentence's time is split between its words by phoneme count
(espeak-ng groups), falling back to character count when espeak read a token as several words
(numbers). Enough for karaoke captions on a dub; not forced alignment.

Text normalization: NFC, bidi marks/tatweel/BOM removed, ي/ى→ی and ك→ک for Persian, whitespace
collapsed. ZWNJ is kept (espeak reads «می‌گیرید» as one word) and Persian digits are read natively.
The API already applies `normalizePersian` before calling.

Errors (`{ "detail": "…" }`): `401` bad/missing bearer token (only when `TTS_API_KEY` is set), `406`
unacceptable `Accept`, `413` text too long, `422` invalid field / unknown voice / voice of another
language / empty text, `503` the voice's model is not installed, `500` synthesis failure.

## Voices

Voice ids are the API's catalog (`MOCK_VOICES` in `packages/ai`). Each maps to a Piper model;
defaults:

| voice id     | Piper model                  |
| ------------ | ---------------------------- |
| `fa-mina`    | `fa_IR-gyro-medium`          |
| `fa-arash`   | `fa_IR-amir-medium`          |
| `fa-sara`    | `fa_IR-gyro-medium`          |
| `fa-dariush` | `fa_IR-reza_ibrahim-medium`  |
| `fa-nava`    | `fa_IR-ganji-medium`         |
| `en-emma`    | `en_US-amy-medium`           |
| `en-james`   | `en_US-ryan-medium`          |
| `ar-layla`   | `ar_JO-kareem-medium`        |
| `ar-omar`    | `ar_JO-kareem-medium`        |

Override with `PIPER_VOICE_MAP=fa-sara=fa_IR-ganji_adabi-medium,fa-nava=<model>#<speaker>`
(`#n` picks a speaker of a multi-speaker model). Unknown ids or unsafe model names fail at startup.
Check each voice's licence on its model card before commercial use (most are CC-BY or public
domain; a few are research-only).

Install a voice = put `<model>.onnx` and `<model>.onnx.json` into `PIPER_VOICES_DIR`:

```bash
python -m piper.download_voices --data-dir /models fa_IR-gyro-medium fa_IR-amir-medium \
  fa_IR-reza_ibrahim-medium fa_IR-ganji-medium en_US-amy-medium en_US-ryan-medium ar_JO-kareem-medium
```

The model hub may be unreachable from servers in Iran: download on another machine and copy the
files into the volume (or bake them in with `docker build --build-arg PIPER_VOICES="…"`).

## Configuration

| env                      | default   |                                                          |
| ------------------------ | --------- | -------------------------------------------------------- |
| `PIPER_VOICES_DIR`       | `/models` | `<model>.onnx` + `.onnx.json` files                      |
| `PIPER_VOICE_MAP`        | —         | overrides of the voice → model table                     |
| `PIPER_PRELOAD`          | —         | voice ids to load at startup (`all` for every voice)     |
| `PIPER_CACHE_VOICES`     | `4`       | models kept in memory (LRU)                              |
| `PIPER_CONCURRENCY`      | `1`       | simultaneous syntheses                                   |
| `PIPER_MAX_CHARS`        | `5000`    |                                                          |
| `PIPER_SENTENCE_SILENCE` | `0.2`     | seconds of silence between sentences (0–2)               |
| `PIPER_RESPONSE`         | `json`    | `json` (audio + timings) \| `audio` (raw WAV)            |
| `PIPER_USE_CUDA`         | `false`   | needs `onnxruntime-gpu` instead of `onnxruntime`         |
| `TTS_API_KEY`            | —         | require `Authorization: Bearer <key>`                    |
| `PORT`                   | `8002`    |                                                          |
| `LOG_LEVEL`              | `INFO`    |                                                          |

## Run

```bash
cd services/tts-piper
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
PIPER_VOICES_DIR=./voices uvicorn app.main:app --port 8002
pytest            # uses a fake voice (no model files); one test runs Piper's real espeak-ng phonemizer
```

Compose: `docker compose --profile tts up -d tts-piper`, then set `TTS_PROVIDER=http` and
`TTS_BASE_URL=http://tts-piper:8002` for `api` and `worker-ai`. Kubernetes: `deploy/k8s/tts-piper.yaml`
(not in `kustomization.yaml` by default; add it when you switch the provider).
