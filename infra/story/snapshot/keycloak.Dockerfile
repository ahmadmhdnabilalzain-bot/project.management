# For filling the demo's snapshot only (scripts/demo/snapshot.py). Never a product image.
FROM pm-ft-api AS library
FROM quay.io/keycloak/keycloak:26.8.4@sha256:2fb894a2f22d48cecaf538fa7c552e6cbd8958dbd4f39f5c2718fbdf37778b17
COPY --from=library /usr/lib/x86_64-linux-gnu/faketime/libfaketime.so.1 /opt/faketime/libfaketime.so.1
