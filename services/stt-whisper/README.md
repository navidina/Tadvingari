# stt-whisper — Persian speech-to-text service

Python FastAPI service that wraps **faster-whisper** and returns word-level timestamps. The worker
calls it when `STT_PROVIDER=whisper-service` (`WHISPER_SERVICE_URL`, default `http://localhost:8001`).
Everything else in the repo runs without it (`STT_PROVIDER=mock`).

Status: **skeleton** — the implementation is owned by the AI/STT phase.

## HTTP contract (the TypeScript client in `packages/ai` codes against this)

`GET /healthz` → `{ "ok": true, "model": "large-v3", "device": "cuda" }`

`POST /transcribe` (multipart: `file` = audio, 16 kHz mono WAV/FLAC/MP3; optional form fields
`language` = `fa` (default), `vad` = `true|false`, `initial_prompt`)

```json
{
  "language": "fa",
  "duration": 42.3,
  "segments": [
    { "start": 0.0, "end": 3.1, "text": "سلام به همه", "words": [
      { "text": "سلام", "start": 0.0, "end": 0.42, "confidence": 0.97 }
    ] }
  ]
}
```

Times are seconds (floats). Text is raw model output; Persian normalization (ي→ی, ك→ک, ZWNJ, digits)
is done in TypeScript (`normalizePersian` in `@tadvingari/shared`) so mock and real providers match.

## Planned layout

```
services/stt-whisper/
  app/main.py          FastAPI app (healthz, transcribe)
  app/model.py         faster-whisper loader (model/device/compute type from env)
  requirements.txt     fastapi, uvicorn, faster-whisper, python-multipart (pinned)
  Dockerfile           CUDA runtime image; CPU variant for dev
  tests/               pytest with a short Persian fixture clip
```

Env: `WHISPER_MODEL` (default `large-v3`), `WHISPER_DEVICE` (`cuda|cpu`), `WHISPER_COMPUTE_TYPE`
(`float16|int8`), `PORT` (default 8001).

Run locally (once implemented):

```bash
cd services/stt-whisper
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --port 8001
```
