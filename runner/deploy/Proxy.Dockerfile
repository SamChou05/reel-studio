FROM caddy:2-alpine
RUN mkdir -p /data/caddy /config/caddy \
    && chown -R 1000:1000 /data /config \
    && if [ -n "$(getcap /usr/bin/caddy)" ]; then setcap -r /usr/bin/caddy; fi
COPY Caddyfile /etc/caddy/Caddyfile
USER 1000:1000
