# Keycloak: the product's image, and on top of it the demo's, for Render. Build context is the REPOSITORY ROOT:
#
#   docker build -f infra/render/keycloak/Dockerfile -t pm-keycloak-demo .                  (demo)
#   docker build -f infra/render/keycloak/Dockerfile --target runtime -t pm-keycloak .      (a client)
#
# What it adds to the official image: the PostgreSQL database vendor and the
# health endpoints baked in at build time (so start-up is fast and `--optimized`
# is valid), our theme, and in the demo stage the demo realm. Everything else (hostname,
# proxy headers, database URL and credentials, admin bootstrap, the demo user
# passwords) is runtime configuration from render.yaml: no value is in the image.
#
# The base image is pinned by digest (verified against the registry on 2026-12-21);
# it already runs as the non-root user `keycloak` (uid 1000).

FROM quay.io/keycloak/keycloak:26.8.4@sha256:2fb894a2f22d48cecaf538fa7c552e6cbd8958dbd4f39f5c2718fbdf37778b17 AS builder
ENV KC_DB=postgres \
    KC_HEALTH_ENABLED=true \
    KC_METRICS_ENABLED=false
RUN /opt/keycloak/bin/kc.sh build

# Red Hat publishes fixes for packages before Keycloak rebuilds its image. The Keycloak image has
# no package manager, so this stage upgrades the named packages in a copy of its file system and
# collects the files they own. The stage is never taken from the build cache
# (scripts/ci/docker-bake.hcl). `rpm -q` prints the versions to the build log. Remove the stage
# when the base image carries nss 3.124.0-8.el9_8 and nspr 4.39.0-8.el9_8 or newer
# (CVE-2026-149235).
FROM registry.access.redhat.com/ubi9/ubi:9.9@sha256:a4b526ded4838f37fb5a3dc14ff242e61444b765ca261caf7ce8a40061f476d5 AS os-fixes
COPY --from=builder / /rootfs/
ENV FIXED_PACKAGES="nspr nss nss-softokn nss-softokn-freebl nss-sysinit nss-util"
# Only the files of these packages are copied below, so the build stops if the upgrade touches any
# other package: the copied package database would then name versions that the image does not have.
RUN others() { rpm --root=/rootfs -qa | grep -vE "^($(echo "$FIXED_PACKAGES" | tr ' ' '|'))-[0-9]|^gpg-pubkey-" | sort; } \
    && before="$(others)" && test -n "$before" \
    && dnf --installroot=/rootfs --releasever=9 --setopt=install_weak_deps=False --nodocs -y upgrade $FIXED_PACKAGES \
    && rpm --root=/rootfs -q $FIXED_PACKAGES \
    && { test "$before" = "$(others)" || { echo "the upgrade changed other packages too"; exit 1; }; }
# The package database goes with the files, so that the image scan sees the installed versions.
# A path the image never had (documentation) is passed over; a missing library stops the build.
RUN mkdir /fixed && cd /rootfs \
    && rpm --root=/rootfs -ql $FIXED_PACKAGES | sort -u | while read -r path; do \
         if [ -L ".$path" ] || [ -f ".$path" ]; then cp -a --parents ".$path" /fixed/ || exit 1; fi; \
       done \
    && cp -a --parents ./var/lib/rpm /fixed/ \
    && test -f /fixed/usr/lib64/libnss3.so && test -f /fixed/usr/lib64/libnspr4.so

FROM quay.io/keycloak/keycloak:26.8.4@sha256:2fb894a2f22d48cecaf538fa7c552e6cbd8958dbd4f39f5c2718fbdf37778b17 AS runtime
COPY --from=os-fixes /fixed/ /
COPY --from=builder /opt/keycloak/ /opt/keycloak/

# The sign-in pages in the look of the app; the realm names the theme.
COPY --chown=1000:0 infra/docker/keycloak/themes/mubinflow /opt/keycloak/themes/mubinflow

ENV KC_DB=postgres \
    KC_HEALTH_ENABLED=true \
    KC_METRICS_ENABLED=false \
    KC_HTTP_ENABLED=true \
    KC_PROXY_HEADERS=xforwarded

# Health lives on the management port (9000), which is not published. The image has
# no curl, so probe it with bash, exactly like the local docker-compose stack does.
HEALTHCHECK --interval=15s --timeout=5s --start-period=90s --retries=10 \
  CMD ["bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/9000 && printf 'GET /health/ready HTTP/1.1\\r\\nHost: localhost\\r\\nConnection: close\\r\\n\\r\\n' >&3 && grep -q '\"status\": \"UP\"' <&3"]

ENTRYPOINT ["/opt/keycloak/bin/kc.sh"]
CMD ["start", "--optimized"]

# The demo adds its realm and its sign-in page, and imports the realm at start. It is the last
# stage, so a build that names no target gets it (Render, CI). A client's images stop at
# `runtime` (scripts/release/images.py).
FROM runtime AS demo
# `--import-realm` reads *.json from this folder on first start; `${NAME}` placeholders
# in the file are resolved from the container environment (docs/deployment/demo-render-neon.md).
# An existing realm is never overwritten, so changing the file later needs a new
# database or a manual change in the admin console.
COPY --chown=1000:0 infra/docker/keycloak/demo/pm-demo-realm.json /opt/keycloak/data/import/pm-demo-realm.json
# The demo's login page: a card per person. It puts passwords into the page, so it exists in this
# demo image only and the whole demo sits behind the private link (infra/edge/gates/demo).
COPY --chown=1000:0 infra/render/demo/theme/ /opt/keycloak/themes/
CMD ["start", "--optimized", "--import-realm"]
