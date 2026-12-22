# Keycloak for the demo, on Render. Build context is the REPOSITORY ROOT:
#
#   docker build -f infra/render/keycloak/Dockerfile -t pm-keycloak-demo .
#
# What it adds to the official image: the PostgreSQL database vendor and the
# health endpoints baked in at build time (so start-up is fast and `--optimized`
# is valid), and the demo realm in the import folder. Everything else (hostname,
# proxy headers, database URL and credentials, admin bootstrap, the demo user
# passwords) is runtime configuration from render.yaml: no value is in the image.
#
# The base image is pinned by digest (verified against the registry on 2026-12-21);
# it already runs as the non-root user `keycloak` (uid 1000).

FROM quay.io/keycloak/keycloak:26.8.4@sha256:787cf57bff6f1b363a17e15bb87e08b9807159c67c22dc643cf794b740157504 AS builder
ENV KC_DB=postgres \
    KC_HEALTH_ENABLED=true \
    KC_METRICS_ENABLED=false
RUN /opt/keycloak/bin/kc.sh build

FROM quay.io/keycloak/keycloak:26.8.4@sha256:787cf57bff6f1b363a17e15bb87e08b9807159c67c22dc643cf794b740157504 AS runtime
COPY --from=builder /opt/keycloak/ /opt/keycloak/

# `--import-realm` reads *.json from this folder on first start; `${NAME}` placeholders
# in the file are resolved from the container environment (docs/deployment/demo-render-neon.md).
# An existing realm is never overwritten, so changing the file later needs a new
# database or a manual change in the admin console.
COPY --chown=1000:0 infra/docker/keycloak/demo/pm-demo-realm.json /opt/keycloak/data/import/pm-demo-realm.json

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
CMD ["start", "--optimized", "--import-realm"]
