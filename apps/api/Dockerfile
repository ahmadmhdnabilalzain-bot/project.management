# Production image for the NestJS API. Build context is the REPOSITORY ROOT:
#
#   docker build -f apps/api/Dockerfile -t pm-api .          (make docker-build-api)
#
# Stages: install + build + prune in `build`, then a minimal `runtime` that holds
# only production dependencies, the compiled code, the SQL migrations and the
# migration runner. No dev dependencies, no source tree, no build tools.
#
# Base images are pinned by digest (verified against the registry on 2026-12-21);
# the tag is kept for humans. Dependabot proposes bumps, so the FROM lines are
# literal (it does not read ARG references). The Node version must equal .nvmrc.

# ---------------------------------------------------------------------------
FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS build
WORKDIR /repo

# Node 26 no longer ships Corepack, so install the exact pnpm the repo pins in
# `packageManager`. Lifecycle scripts stay off (pnpm-workspace.yaml allowBuilds).
RUN npm install --global --ignore-scripts pnpm@12.26.0 && pnpm --version

COPY . .

# Lockfile only: the build fails if pnpm-lock.yaml and the manifests disagree.
RUN pnpm install --frozen-lockfile --filter @pm/api...

# The API and every workspace package it depends on, in topological order: they must be
# compiled before the API (and before `pnpm deploy` copies them). The `...` selector means a
# new dependency needs no edit here.
RUN pnpm --filter "@pm/api..." build

# Source maps are for error tooling, not for the runtime image: do not ship them.
RUN find apps/api/dist -name '*.map' -delete

# Production-only dependency tree for the API, workspace packages included.
RUN pnpm --filter @pm/api deploy --prod /out

# ---------------------------------------------------------------------------
FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS runtime

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    CLIENT_DIR=/app/client \
    CLIENT_MASTER_DIR=/app/master \
    PORT=3000

# Build facts, stamped on every log line (L-059): the release and the commit this image was built
# from. They are baked in, not typed at deployment. Without them the image starts in the demo, and
# refuses to start in the production profile. Render passes RENDER_GIT_COMMIT to its builds.
ARG APP_VERSION
ARG APP_COMMIT
ARG RENDER_GIT_COMMIT
ENV APP_VERSION=${APP_VERSION} \
    APP_COMMIT=${APP_COMMIT:-${RENDER_GIT_COMMIT}}

WORKDIR /app

# The process only ever runs `node`. The package managers in the base image are not used at
# run time and carry their own dependencies (and findings), so they are removed.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /usr/local/bin/yarn /usr/local/bin/yarnpkg

# qpdf reads an uploaded PDF once, the way viewers do, before anything is drawn on it
# (src/platform/documents/overlay). `prlimit`, which bounds it, is in the base image.
# Tesseract (Apache-2.0) with its English and Arabic data reads scanned pages for search, on this
# server (src/platform/documents/ocr). It runs only where DOCUMENT_OCR_ENABLED=true.
# DXF to PDF (src/platform/documents/cad), only where the installation converts drawings:
# `--build-arg DRAWING_CONVERTER=true`, then DRAWING_CONVERSION_ENABLED=true. It adds a Python
# interpreter with the pinned libraries, so an image without it stays as small as before.
ARG DRAWING_CONVERTER=false
COPY apps/api/cad-converter/*.py apps/api/cad-converter/requirements.txt ./cad-converter/
RUN packages='qpdf tesseract-ocr tesseract-ocr-eng tesseract-ocr-ara' \
    && if [ "$DRAWING_CONVERTER" = true ]; then packages="$packages python3 python3-venv"; fi \
    && apt-get update \
    && apt-get install --yes --no-install-recommends $packages \
    && if [ "$DRAWING_CONVERTER" = true ]; then \
         python3 -m venv /opt/pm-cad \
         && /opt/pm-cad/bin/pip install --no-cache-dir --require-hashes -r cad-converter/requirements.txt; \
       fi \
    && rm -rf /var/lib/apt/lists/*

# Root-owned and read-only to the process: the `node` user (uid 1000, from the
# base image) can read and execute the code but cannot change it.
# Starts every program that reads an uploaded file with no more than it needs.
COPY apps/api/confine/confine.pl ./confine/
# The worker reads this at start, to know that the installed Tesseract still reads Arabic.
COPY apps/api/ocr-check/arabic.png ./ocr-check/
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/package.json ./package.json
COPY --from=build /repo/apps/api/dist ./dist
COPY --from=build /repo/apps/api/drizzle ./drizzle
COPY infra/render/migrate.mjs ./migrate.mjs
# The client folder (L-059): empty in the master, a client copy's own settings otherwise.
COPY --from=build /repo/client ./client
# What the product ships, which the client's labels and colours are checked against at startup.
COPY --from=build /repo/apps/web/src/locales ./master/locales
COPY --from=build /repo/apps/web/src/styles/tokens.css ./master/styles/tokens.css

# Group 0 (and everyone) can read and traverse everything, nobody but root can write:
# OpenShift runs the container as a random UID in group 0. Root-owned, group 0.
RUN chown -R 0:0 /app && chmod -R u=rwX,g=rX,o=rX /app

# Numeric, so Kubernetes can verify `runAsNonRoot` (it cannot resolve the name `node`).
# 1000 is the base image's `node` user. OpenShift ignores it and assigns a random UID
# in group 0: nothing under /app needs writing, and every file is world-readable.
USER 1000
EXPOSE 3000

# Liveness only (no dependency checks): a database blip must restart nothing.
# Node's own fetch is used because the slim image has no curl or wget.
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

CMD ["node", "--import", "./dist/platform/telemetry/register.js", "dist/main.js"]
