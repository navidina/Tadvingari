"""FastAPI app: `GET /health` (`/healthz`), `POST /transcribe`.

Run: `uvicorn app.main:app --host 0.0.0.0 --port 8001`
"""

from __future__ import annotations

import logging
import os
import secrets
import shutil
import tempfile
import threading
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator

from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from . import __version__
from .config import Settings
from .model import Transcriber, WhisperTranscriber

log = logging.getLogger("stt-whisper")

_CHUNK = 1024 * 1024
_TRUE = {"1", "true", "yes", "on"}


def _flag(value: str | None, default: bool) -> bool:
    if value is None or value == "":
        return default
    return value.strip().lower() in _TRUE


def create_app(settings: Settings | None = None, transcriber: Transcriber | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    engine: Transcriber = transcriber or WhisperTranscriber(settings)
    gate = threading.BoundedSemaphore(settings.concurrency)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        if settings.preload and hasattr(engine, "warmup"):
            try:
                await run_in_threadpool(engine.warmup)  # type: ignore[attr-defined]
            except Exception:  # keep serving /health with the load error
                log.exception("model preload failed")
        yield

    app = FastAPI(title="Tadvingari STT (faster-whisper)", version=__version__, lifespan=lifespan)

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

    @app.post("/transcribe", dependencies=[Depends(require_key)])
    async def transcribe(
        file: UploadFile = File(...),
        language: str | None = Form(None),
        vad: str | None = Form(None),
        word_timestamps: str | None = Form(None),
        initial_prompt: str | None = Form(None),
    ) -> JSONResponse:
        lang = (language or settings.default_language).strip().lower()
        if lang == "auto":
            lang_arg: str | None = None
        elif lang in settings.allowed_languages:
            lang_arg = lang
        else:
            raise HTTPException(status_code=422, detail=f"unsupported language '{lang}'")
        if initial_prompt and len(initial_prompt) > 1000:
            raise HTTPException(status_code=422, detail="initial_prompt too long (max 1000 chars)")

        limit = settings.max_upload_mb * 1024 * 1024
        suffix = os.path.splitext(file.filename or "")[1][:10] or ".bin"
        tmpdir = tempfile.mkdtemp(prefix="stt-")
        path = os.path.join(tmpdir, f"audio{suffix}")
        try:
            size = 0
            with open(path, "wb") as out:
                while chunk := await file.read(_CHUNK):
                    size += len(chunk)
                    if size > limit:
                        raise HTTPException(status_code=413, detail=f"audio exceeds {settings.max_upload_mb} MB")
                    out.write(chunk)
            if size == 0:
                raise HTTPException(status_code=422, detail="empty audio file")

            def run() -> dict[str, Any]:
                with gate:
                    return engine.transcribe(
                        path,
                        language=lang_arg,
                        vad=_flag(vad, True),
                        word_timestamps=_flag(word_timestamps, True),
                        initial_prompt=initial_prompt,
                    )

            try:
                result = await run_in_threadpool(run)
            except HTTPException:
                raise
            except Exception as exc:
                msg = str(exc)
                # PyAV/FFmpeg decode errors → client error; anything else → 500
                if "Invalid data" in msg or "could not decode" in msg.lower() or exc.__class__.__name__ in {"InvalidDataError", "AVError"}:
                    raise HTTPException(status_code=422, detail=f"cannot decode audio: {msg}") from exc
                log.exception("transcription failed")
                raise HTTPException(status_code=500, detail="transcription failed") from exc
            return JSONResponse(result)
        finally:
            await file.close()
            shutil.rmtree(tmpdir, ignore_errors=True)

    return app


logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO").upper(), format="%(asctime)s %(levelname)s %(name)s %(message)s")
app = create_app()
