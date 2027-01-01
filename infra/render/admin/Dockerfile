# pm-demo-admin of the hosted demo (render.yaml): psql and the demo's database scripts, for the
# one-off jobs of scripts/demo/demo.py. It serves nothing. Never part of a client's installation.
FROM postgres:18.7-alpine@sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71 AS os-fixes

# Fixes published after the pinned image was made; never taken from a cache (docker-bake.hcl).
RUN apk upgrade --no-cache

FROM os-fixes AS runtime

# The image's way down from root; this one never is root, and the binary only adds findings.
RUN rm /usr/local/bin/gosu

COPY infra/neon/01-app-roles.sql infra/neon/02-keycloak-role.sql infra/render/demo/seed.sql \
     infra/render/admin/admin.sh infra/render/admin/age.sql /admin/

USER 70
ENTRYPOINT []
CMD ["sleep", "infinity"]
HEALTHCHECK NONE
