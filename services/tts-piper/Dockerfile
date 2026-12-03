# Self-hosted TTS (Piper). Build: docker build -t tadvingari/tts-piper services/tts-piper
# Voice models live in /models (<name>.onnx + <name>.onnx.json). Bake voices in at build time
# (needs access to the model hub) with --build-arg PIPER_VOICES="fa_IR-gyro-medium fa_IR-amir-medium",
# or pre-populate the volume (README, "Voices").
FROM python:3.12-slim

ARG PIPER_VOICES=""
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIPER_VOICES_DIR=/models \
    PORT=8002

WORKDIR /srv
COPY requirements.txt .
RUN pip install -r requirements.txt \
 && useradd --system --uid 10001 --home /srv tts \
 && mkdir -p /models \
 && if [ -n "$PIPER_VOICES" ]; then python -m piper.download_voices --data-dir /models $PIPER_VOICES; fi \
 && chown -R tts /models

COPY app ./app
USER tts
VOLUME ["/models"]
EXPOSE 8002
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import os,urllib.request;urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"PORT\",\"8002\")}/health',timeout=4)" || exit 1
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT} --workers 1 --timeout-keep-alive 75"]
