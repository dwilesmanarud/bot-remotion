# Linux x86_64 CPU-only VPS image for Remotion + three.js 3D Diorama shorts
# Pinned to Node 20 LTS + Debian Bookworm Slim + Chrome Headless Shell (gl=swangle)
FROM node:20-bookworm-slim

ARG PREFETCH_PIPER_ID=1
ARG PREFETCH_PIPER_EN=0

ENV DEBIAN_FRONTEND=noninteractive \
    TZ=Asia/Jakarta \
    REMOTION_GL=swangle \
    REMOTION_TMP=/app/tmp \
    HF_HOME=/app/models/hf \
    PIPER_MODELS_DIR=/app/models/piper \
    VIRTUAL_ENV=/opt/venv \
    PATH="/opt/venv/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" \
    PYTHONUNBUFFERED=1

# 1. System dependencies for Chromium Headless Shell, Swangle WebGL, FFmpeg, fonts, and Python venv
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    ffmpeg \
    tzdata \
    util-linux \
    python3 \
    python3-pip \
    python3-venv \
    libnss3 \
    libnspr4 \
    libdbus-1-3 \
    libatk1.0-0 \
    libatk-bridge2.0-0 \
    libcups2 \
    libdrm2 \
    libxkbcommon0 \
    libxcomposite1 \
    libxdamage1 \
    libxfixes3 \
    libxrandr2 \
    libgbm1 \
    libasound2 \
    libpango-1.0-0 \
    libcairo2 \
    libxshmfence1 \
    libx11-xcb1 \
    libgl1 \
    libgl1-mesa-dri \
    libegl1 \
    fonts-dejavu-core \
    fonts-liberation \
    fonts-noto-core \
    && rm -rf /var/lib/apt/lists/*

# 2. Python virtual environment (Piper TTS offline, faster-whisper CPU int8, numpy/scipy DSP, Pillow captions)
RUN python3 -m venv /opt/venv \
    && /opt/venv/bin/pip install --no-cache-dir --upgrade pip

WORKDIR /app

COPY requirements.txt ./
RUN /opt/venv/bin/pip install --no-cache-dir -r requirements.txt

# 3. Node dependencies (pinned three@0.170.0, postprocessing@6.36.6, @react-three/postprocessing@3.0.4)
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi \
    && test ! -d node_modules/@react-three/postprocessing/node_modules/postprocessing \
    && npx remotion browser ensure

# 4. Copy project source
COPY . .

# 5. Prepare runtime directories + optional prefetch into /opt/models-cache (preserved even when ./models is bind-mounted)
RUN mkdir -p /app/data /app/out /app/tmp /app/models/piper /app/models/hf /opt/models-cache/piper /app/assets/music /app/assets/sfx /app/logs \
    && if [ "$PREFETCH_PIPER_ID" = "1" ]; then \
         curl -fsSL "https://huggingface.co/rhasspy/piper-voices/resolve/main/id/id_ID/news_tts/medium/id_ID-news_tts-medium.onnx?download=true" \
           -o /opt/models-cache/piper/id_ID-news_tts-medium.onnx \
         && curl -fsSL "https://huggingface.co/rhasspy/piper-voices/resolve/main/id/id_ID/news_tts/medium/id_ID-news_tts-medium.onnx.json?download=true" \
           -o /opt/models-cache/piper/id_ID-news_tts-medium.onnx.json ; \
       fi \
    && if [ "$PREFETCH_PIPER_EN" = "1" ]; then \
         curl -fsSL "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx?download=true" \
           -o /opt/models-cache/piper/en_US-lessac-medium.onnx \
         && curl -fsSL "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx.json?download=true" \
           -o /opt/models-cache/piper/en_US-lessac-medium.onnx.json ; \
       fi \
    && chmod +x /app/pipeline/run_daily.sh \
    && useradd -m -u 1001 botuser \
    && chown -R botuser:botuser /app /opt/models-cache

USER botuser

ENTRYPOINT ["/app/pipeline/run_daily.sh"]
