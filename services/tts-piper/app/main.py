"""FastAPI app: `GET /health` (`/healthz`), `GET /voices`, `POST /synthesize`.

`POST /synthesize` is the contract of the API's `http` TTS provider (packages/ai HttpTtsProvider,
`TTS_PROVIDER=http`, `TTS_BASE_URL=http://tts-piper:8002`): JSON `{text, language, voice, speed,
format: "wav", model?}` in; JSON `{audio_base64, mime, duration, words, model}` (default) or raw
`audio/wav` out.

Run: `uvicorn app.main:app --host 0.0.0.0 --port 8002`
"""

from __future__ import annotations

import base64
import logging
import os
import secrets
import threading
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from . import __version__
from .config import Settings
from .model import PiperSynthesizer, Synthesizer, UnknownVoice, VoiceNotInstalled, normalize_text
from .voices import LANGUAGES

log = logging.getLogger("tts-piper")


class SynthesizeBody(BaseModel):
    model_config = ConfigDict(extra="ignore")

    text: str = Field(min_length=1)
    language: str = "fa"
    voice: str | None = None
    speed: float = Field(default=1.0, gt=0, le=4)
    format: str = "wav"
    model: str | None = None


def create_app(settings: Settings | None = None, synthesizer: Synthesizer | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    engine: Synthesizer = synthesizer or PiperSynthesizer(settings)
    gate = threading.BoundedSemaphore(settings.concurrency)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        if settings.preload and hasattr(engine, "warmup"):
            try:
                await run_in_threadpool(engine.warmup)  # type: ignore[attr-defined]
            except Exception:  # keep serving /health with the missing voices listed
                log.exception("voice preload failed")
        yield

    app = FastAPI(title="Tadvingari TTS (Piper)", version=__version__, lifespan=lifespan)

    def require_key(request: Request) -> None:
        if not settings.api_key:
            return
        auth = request.headers.get("authorization", "")
        token = auth[7:] if auth.lower().startswith("bearer ") else ""
        if not secrets.compare_digest(token.encode(), settings.api_key.encode()):
            raise HTTPException(status_code=401, detail="invalid or missing bearer token")

    def health() -> dict[str, Any]:
        return {"ok": True, "version": __version__, **engine.info()}

    app.add_api_route("/health", health, methods=["GET"])
    app.add_api_route("/healthz", health, methods=["GET"], include_in_schema=False)

    @app.get("/voices", dependencies=[Depends(require_key)])
    def voices(language: str | None = None) -> dict[str, Any]:
        return {"voices": engine.voices(language)}

    @app.post("/synthesize", dependencies=[Depends(require_key)])
    async def synthesize(body: SynthesizeBody, request: Request) -> Response:
        language = body.language.strip().lower()
        if language not in LANGUAGES:
            raise HTTPException(status_code=422, detail=f"unsupported language '{language}'")
        if body.format.lower() != "wav":
            raise HTTPException(status_code=422, detail="only format 'wav' is supported")
        text = normalize_text(body.text, language)
        if not text:
            raise HTTPException(status_code=422, detail="text is empty")
        if len(text) > settings.max_chars:
            raise HTTPException(status_code=413, detail=f"text exceeds {settings.max_chars} characters")
        speed = min(2.0, max(0.5, body.speed))

        accept = request.headers.get("accept", "").lower()
        wants_json = settings.response == "json" and ("application/json" in accept or not accept or "*/*" in accept)
        if not wants_json and accept and "audio/" not in accept and "*/*" not in accept:
            raise HTTPException(status_code=406, detail="accept audio/wav or application/json")

        def run() -> Any:
            with gate:
                return engine.synthesize(text, language=language, voice=body.voice, speed=speed)

        try:
            result = await run_in_threadpool(run)
        except UnknownVoice as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except VoiceNotInstalled as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except Exception as exc:
            log.exception("synthesis failed")
            raise HTTPException(status_code=500, detail="synthesis failed") from exc

        wav = result.wav()
        duration = round(result.duration, 3)
        if wants_json:
            return JSONResponse(
                {
                    "audio_base64": base64.b64encode(wav).decode("ascii"),
                    "mime": "audio/wav",
                    "duration": duration,
                    "words": result.words,
                    "model": result.model,
                    "voice": result.voice,
                    "sample_rate": result.sample_rate,
                }
            )
        return Response(
            content=wav,
            media_type="audio/wav",
            headers={"x-audio-duration": str(duration), "x-tts-model": result.model, "x-tts-voice": result.voice},
        )

    return app


logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO").upper(), format="%(asctime)s %(levelname)s %(name)s %(message)s")
app = create_app()
