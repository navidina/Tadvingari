# stt-whisper — Persian speech-to-text service

Python FastAPI service that wraps **faster-whisper** (CTranslate2) and returns word-level
timestamps. The worker calls it when `STT_PROVIDER=whisper-service` (`WHISPER_SERVICE_URL`,
default `http://localhost:8001`) through `WhisperServiceSttProvider` in `packages/ai`. Everything
else in the repo runs without it (`STT_PROVIDER=mock`).

## HTTP contract

`GET /health` (alias `/healthz`) →
`{ "ok": true, "version": "1.0.0", "model": "large-v3", "device": "cuda", "compute_type": "float16", "loaded": true }`
(`load_error` is added when the model failed to load; the model loads lazily on the first request,
or at startup with `WHISPER_PRELOAD=true`). Health is never behind auth.

`POST /transcribe` — multipart form:

| field             | default | notes                                                      |
| ----------------- | ------- | ---------------------------------------------------------- |
| `file`            | —       | audio/video in any FFmpeg-readable format (PyAV decodes)   |
| `language`        | `fa`    | `fa`, `en`, `ar` or `auto` (language detection)            |
| `vad`             | `true`  | Silero VAD filter (skips silence, fewer hallucinations)    |
| `word_timestamps` | `true`  |                                                            |
| `initial_prompt`  | —       | ≤ 1000 chars; vocabulary hints (brand names, jargon)       |

```json
{
  "language": "fa",
  "language_probability": 0.99,
  "duration": 42.3,
  "model": "large-v3",
  "text": "سلام به همه …",
  "words": [{ "text": "سلام", "start": 0.0, "end": 0.42, "probability": 0.97, "confidence": 0.97 }],
  "segments": [
    { "id": 0, "start": 0.0, "end": 3.1, "text": "سلام به همه", "avg_logprob": -0.21, "no_speech_prob": 0.01,
      "words": [{ "text": "سلام", "start": 0.0, "end": 0.42, "probability": 0.97, "confidence": 0.97 }] }
  ]
}
```

Times are seconds (3 decimals), word timings are monotonic and clamped to their segment. Text is
raw model output; Persian normalization (ي→ی, ك→ک, ZWNJ for می‌/ها, punctuation) and caption
segmentation are done in TypeScript (`packages/ai`) so mock and real providers behave the same.

Errors: `401` bad/missing bearer token (only when `WHISPER_API_KEY` is set), `413` upload too
large, `422` empty/undecodable audio or invalid field, `500` model failure. Bodies are FastAPI's
`{ "detail": "…" }`.

## Configuration

| env                         | default                         |                                                  |
| --------------------------- | ------------------------------- | ------------------------------------------------ |
| `WHISPER_MODEL`             | `large-v3`                      | size (`tiny`…`large-v3`, `turbo`) or local path  |
| `WHISPER_DEVICE`            | `auto`                          | `auto` \| `cuda` \| `cpu`                        |
| `WHISPER_COMPUTE_TYPE`      | `float16` on CUDA, `int8` on CPU |                                                 |
| `WHISPER_BEAM_SIZE`         | `5`                             |                                                  |
| `WHISPER_CPU_THREADS`       | `0` (auto)                      |                                                  |
| `WHISPER_NUM_WORKERS`       | `1`                             | CTranslate2 workers                              |
| `WHISPER_CONCURRENCY`       | `1`                             | simultaneous transcriptions (GPU memory bound)   |
| `WHISPER_MODEL_DIR`         | HF cache                        | download/cache dir (`/models` in the images)     |
| `WHISPER_LOCAL_FILES_ONLY`  | `false`                         | never download (air-gapped / pre-baked weights)  |
| `WHISPER_PRELOAD`           | `false`                         | load the model at startup                        |
| `WHISPER_MAX_UPLOAD_MB`     | `500`                           |                                                  |
| `WHISPER_API_KEY`           | —                               | require `Authorization: Bearer <key>`            |
| `WHISPER_DEFAULT_LANGUAGE`  | `fa`                            |                                                  |
| `PORT`                      | `8001`                          |                                                  |
| `LOG_LEVEL`                 | `INFO`                          |                                                  |

Model weights come from Hugging Face on first use. In Iran, Hugging Face may be unreachable:
pre-download the CTranslate2 model (`Systran/faster-whisper-large-v3`) on another machine, mount it
into `/models` and set `WHISPER_LOCAL_FILES_ONLY=true` (or set `WHISPER_MODEL` to the directory).

## Run

```bash
cd services/stt-whisper
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
WHISPER_MODEL=small WHISPER_DEVICE=cpu uvicorn app.main:app --port 8001
pytest            # unit tests use a fake model; no weights needed
```

Docker:

```bash
# CPU (dev): small int8 model
docker build -t tadvingari/stt-whisper:cpu services/stt-whisper
docker run -p 8001:8001 -v whisper-models:/models tadvingari/stt-whisper:cpu

# GPU (prod): large-v3 float16, preloaded
docker build -f services/stt-whisper/Dockerfile.cuda -t tadvingari/stt-whisper:cuda services/stt-whisper
docker run --gpus all -p 8001:8001 -v whisper-models:/models tadvingari/stt-whisper:cuda
```

Throughput guide: large-v3 float16 on a T4 transcribes roughly 10–20× real time with VAD; on an
8-core CPU with `small`/int8 expect ~1–3× real time. Keep `WHISPER_CONCURRENCY=1` per GPU and scale
with replicas.

## Layout

```
app/config.py     Settings from env
app/model.py      lazy faster-whisper loader + result conversion (convert_result)
app/main.py       FastAPI app factory (create_app) + module-level `app`
tests/            pytest: API contract with a fake transcriber, conversion, loader options
Dockerfile        CPU image     Dockerfile.cuda   CUDA 12 / cuDNN 9 image
```
