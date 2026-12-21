# Public auth edge (pm-demo-auth): Caddy that exposes only the OIDC paths of the
# PRIVATE Keycloak service. Build context is the REPOSITORY ROOT:
#
#   docker build -f infra/render/auth-edge/Dockerfile -t pm-auth-edge .
#
# The rules are in infra/edge/Caddyfile.auth. Base image pinned by digest, the same
# image as the web edge (apps/web/Dockerfile).

ARG CADDY_IMAGE=caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0

FROM ${CADDY_IMAGE}

# Security fixes that Alpine has published since the base image was built. `image-scan` in CI
# fails when a fixable HIGH or CRITICAL finding remains.
RUN apk upgrade --no-cache

# Non-root, with a plain copy of the binary (the stock one carries a file capability
# that fails under a non-root user; port 10000 needs none). The original is removed.
RUN addgroup -S -g 10001 app \
 && adduser -S -u 10001 -G app -H -s /sbin/nologin app \
 && cp /usr/bin/caddy /usr/local/bin/caddy \
 && rm /usr/bin/caddy \
 && mkdir -p /tmp/caddy \
 && chown app:app /tmp/caddy

ENV XDG_DATA_HOME=/tmp/caddy \
    XDG_CONFIG_HOME=/tmp/caddy \
    PORT=10000

COPY infra/edge/Caddyfile.auth /etc/caddy/Caddyfile

USER app
EXPOSE 10000

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD ["sh", "-c", "wget -q -O /dev/null http://127.0.0.1:${PORT}/healthz"]

CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
