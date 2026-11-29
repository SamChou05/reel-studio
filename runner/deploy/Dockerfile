FROM node:22-bookworm-slim

ARG CODEX_VERSION=0.151.0
ENV NODE_ENV=production \
    HOME=/home/node \
    CODEX_HOME=/home/node/.codex \
    REEL_RUNNER_STATE_DIR=/home/node/.local/state/reel-studio \
    FFMPEG_PATH=/usr/bin/ffmpeg \
    PLAYWRIGHT_BROWSERS_PATH=/opt/reel-browsers

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates espeak-ng ffmpeg fonts-dejavu-core git \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global --no-audit --no-fund "@openai/codex@${CODEX_VERSION}" \
    && install -d -m 0700 -o node -g node /home/node/.codex /home/node/.local/state/reel-studio

WORKDIR /app
COPY media/package.json media/package-lock.json media/
RUN npm ci --prefix media --no-audit --no-fund \
    && node media/node_modules/playwright-core/cli.js install --with-deps --only-shell chromium \
    && rm -rf /var/lib/apt/lists/*
COPY *.mjs ./
COPY media/*.mjs media/
COPY media/audio-tags.py media/
COPY media/fonts/ media/fonts/
COPY media/assets/ media/assets/

USER node
RUN node --input-type=module -e "await import('./media/index.mjs')" \
    && codex --version && ffmpeg -version >/dev/null && espeak-ng --version
CMD ["node", "main.mjs"]
