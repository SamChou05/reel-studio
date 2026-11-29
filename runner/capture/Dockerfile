FROM node:22-bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends chromium pulseaudio pulseaudio-utils ca-certificates fonts-liberation \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /opt/reel-capture \
    && npm install --prefix /opt/reel-capture --no-fund --no-audit playwright-core@1.65.1
WORKDIR /opt/reel-capture
COPY player.mjs ./
USER node
CMD ["node", "player.mjs"]
