# The PDF renderer for the demo, on Render (ADR-0017 D1). Build context is the REPOSITORY ROOT.
#
# The flags are those of infra/renderer/compose.yaml, which defines the hardened instance;
# apps/api/test/renderer-config.test.ts keeps the two the same. Render cannot mount read-only
# file systems or drop capabilities, so those protections of the compose file are missing here:
# acceptable for a demo that renders our own HTML of synthetic data, on a private service.
# The fonts that compose covers with empty mounts are removed from the image instead.
#
# Credentials are runtime settings (render.yaml): no value is in the image.
FROM gotenberg/gotenberg:9.14.0@sha256:8edd96f0388e01c5f6b1ea84fe53d5f98abcd68a444030260004551f84433cf9

# The image's fonts go, so every glyph comes from a font sent with the request. One
# symbols-only face stays (truetype/libreoffice): with none, Chromium prints no text.
USER root
RUN rm -rf /usr/share/fonts/X11/* /usr/share/fonts/opentype/* /usr/share/fonts/type1/* \
      /usr/share/fonts/truetype/crosextra/* /usr/share/fonts/truetype/dejavu/* \
      /usr/share/fonts/truetype/liberation/* /usr/share/fonts/truetype/noto/* \
      /usr/local/share/fonts/* \
    && fc-cache -f
USER gotenberg

ENV CHROMIUM_ALLOW_LIST="^file:///tmp/" \
    CHROMIUM_DENY_PRIVATE_IPS="true" \
    CHROMIUM_DENY_PUBLIC_IPS="true" \
    PDF_DENY_PRIVATE_IPS="true" \
    PDF_DENY_PUBLIC_IPS="true" \
    CHROMIUM_DISABLE_JAVASCRIPT="true" \
    API_DISABLE_DOWNLOAD_FROM="true" \
    WEBHOOK_DISABLE="true" \
    LIBREOFFICE_DISABLE_ROUTES="true" \
    API_ENABLE_BASIC_AUTH="true" \
    API_TIMEOUT="60s" \
    API_BODY_LIMIT="100MB" \
    CHROMIUM_MAX_QUEUE_SIZE="20" \
    CHROMIUM_MAX_CONCURRENCY="3" \
    CHROMIUM_MAX_MEMORY="800MB" \
    CHROMIUM_RESTART_AFTER="100" \
    CHROMIUM_AUTO_START="true" \
    HOME="/home/gotenberg"
