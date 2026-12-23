# For filling the demo's snapshot only (scripts/demo/snapshot.py). Never a product image.
FROM valkey/valkey:9.2.2-alpine@sha256:ae04a5023e8dcdcf6aee74542ca38e1e55769bad888e7b2fb99c232b6a63b21a
RUN apk add --no-cache libfaketime
