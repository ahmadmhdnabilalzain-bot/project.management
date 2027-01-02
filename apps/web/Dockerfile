# Production image for the web app: the built SPA served by Caddy, which also
# proxies `/api/*` to the private API so the browser sees ONE origin
# (infra/edge/Caddyfile explains why). Build context is the REPOSITORY ROOT:
#
#   docker build -f apps/web/Dockerfile \
#     --build-arg VITE_DEPLOYMENT_PROFILE=demo -t pm-web .        (make docker-build-web)
#
# Render passes a service's environment variables to the build as ARGs, so the
# same VITE_* names are set on the service in render.yaml. They are PUBLIC
# values (they end up in the browser bundle); never pass a secret as a build arg.
#
# Base images are pinned by digest (verified against the registry on 2026-12-21), in
# literal FROM lines so that Dependabot can bump them.

# ---------------------------------------------------------------------------
FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS build
WORKDIR /repo

RUN npm install --global --ignore-scripts pnpm@12.26.0 && pnpm --version

COPY . .
RUN pnpm install --frozen-lockfile --filter @pm/web...

# Build-time configuration (public values). The app validates them again at startup
# (apps/web/src/config/env.ts), but a wrong value is cheaper to catch here.
ARG VITE_API_BASE_PATH=/api
ARG VITE_DEPLOYMENT_PROFILE
# `true` only with a sign-in service that shows one card per person (the hosted demo).
ARG VITE_SIGN_IN_CARDS=false

RUN case "$VITE_DEPLOYMENT_PROFILE" in \
      local|demo|production) ;; \
      *) echo "build arg VITE_DEPLOYMENT_PROFILE must be local, demo or production" >&2; exit 1 ;; \
    esac

# Compiles every workspace package the web app depends on (it reads their dist), in topological
# order, then type-checks, bundles and enforces the gzip budget. The `...` selector means a new
# dependency needs no edit here.
RUN pnpm --filter "@pm/web..." build

# Source maps are for error tooling, not for the public: do not serve them.
RUN find apps/web/dist -name '*.map' -delete

# ---------------------------------------------------------------------------
FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 AS runtime

# Security fixes that Alpine has published since the base image was built. The `images` job in CI
# fails when a fixable HIGH or CRITICAL finding remains.
RUN apk upgrade --no-cache

# The stock image runs as root and its binary carries a file capability that fails
# to start under a non-root user when the runtime drops it. A plain copy loses the
# capability; port 10000 is unprivileged, so none is needed. The original is removed, so that
# the image holds one copy of the binary.
RUN addgroup -S -g 10001 app \
 && adduser -S -u 10001 -G app -H -s /sbin/nologin app \
 && cp /usr/bin/caddy /usr/local/bin/caddy \
 && rm /usr/bin/caddy \
 && mkdir -p /srv /tmp/caddy \
 && chown app:0 /tmp/caddy \
 && chmod g=u /tmp/caddy

# Caddy writes nothing it needs to keep (admin API and certificate storage are off).
ENV XDG_DATA_HOME=/tmp/caddy \
    XDG_CONFIG_HOME=/tmp/caddy \
    PORT=10000

COPY --from=build /repo/apps/web/dist /srv
COPY infra/edge/Caddyfile /etc/caddy/Caddyfile
# `none` leaves the site as it is. The demo's blueprint sets `demo`, which puts the whole site
# behind its private link. No other build sets this (scripts/tests/test_demo_entry_guards.py).
ARG EDGE_GATE=none
COPY infra/edge/gates/${EDGE_GATE}/ /etc/caddy/gate/

# Readable by group 0 and everyone, writable by root only (random UID in group 0 on OpenShift).
RUN chown -R 0:0 /srv /etc/caddy/Caddyfile /etc/caddy/gate && chmod -R u=rwX,g=rX,o=rX /srv /etc/caddy/Caddyfile /etc/caddy/gate

# Numeric (matches `app` above), so Kubernetes can verify `runAsNonRoot`. OpenShift
# assigns a random UID in group 0 instead: /tmp/caddy is group-0 writable (g=u), and
# the Helm chart mounts an emptyDir on /tmp for a read-only root file system.
USER 10001
EXPOSE 10000

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD ["sh", "-c", "wget -q -O /dev/null http://127.0.0.1:${PORT}/healthz"]

CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
