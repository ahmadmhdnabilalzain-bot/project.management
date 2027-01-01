#!/usr/bin/env bash
# The bucket, the identities and the lifecycle rule of the demo's file store (pm-demo-files),
# run once from a machine with Docker after the store has deployed
# (docs/deployment/demo-render-neon.md, "Step 2"). Safe to run again.
#
# Reads from the environment, never from the command line:
#   STORE_URL            https://<pm-demo-files host>
#   MINIO_ROOT_PASSWORD  the value typed into pm-demo-files
#   S3_SECRET_ACCESS_KEY, S3_UPLOAD_SECRET_ACCESS_KEY, S3_DOCUMENT_SECRET_ACCESS_KEY
#                        the values typed into pm-demo-api and pm-demo-worker
set -euo pipefail

: "${STORE_URL:?}" "${MINIO_ROOT_PASSWORD:?}" "${S3_SECRET_ACCESS_KEY:?}"
: "${S3_UPLOAD_SECRET_ACCESS_KEY:?}" "${S3_DOCUMENT_SECRET_ACCESS_KEY:?}"

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
image="$(sed -n 's/^ *image: \(pgsty\/minio.*\)$/\1/p' "$root/infra/docker/docker-compose.yml" | head -1)"

# The script also makes the identities of the orphan sweep and the audit anchor, which the demo
# does not use: they get random values that nobody keeps.
unused() { openssl rand -hex 20; }

export MINIO_URL="$STORE_URL" MINIO_ROOT_USER=pm_demo_root MINIO_ROOT_PASSWORD
export BUCKET=pm-demo-files ANCHOR_BUCKET=pm-demo-unused-anchors
export API_KEY=pm_demo_api API_SECRET="$S3_SECRET_ACCESS_KEY"
export UPLOAD_KEY=pm_demo_upload UPLOAD_SECRET="$S3_UPLOAD_SECRET_ACCESS_KEY"
export DOCUMENT_KEY=pm_demo_document DOCUMENT_SECRET="$S3_DOCUMENT_SECRET_ACCESS_KEY"
export SWEEP_KEY=pm_demo_sweep ANCHOR_KEY=pm_demo_anchor
SWEEP_SECRET="$(unused)" ANCHOR_SECRET="$(unused)"
export SWEEP_SECRET ANCHOR_SECRET

# `-e NAME` passes the value without putting it on the command line. DOCKER_NETWORK is for
# trying this against a local store.
names=(MINIO_URL MINIO_ROOT_USER MINIO_ROOT_PASSWORD BUCKET ANCHOR_BUCKET API_KEY API_SECRET
  UPLOAD_KEY UPLOAD_SECRET SWEEP_KEY SWEEP_SECRET DOCUMENT_KEY DOCUMENT_SECRET ANCHOR_KEY ANCHOR_SECRET)
flags=()
for name in "${names[@]}"; do flags+=(-e "$name"); done
# Where the way out is a proxy of this machine (a cloud session), a container cannot reach it on a
# network of its own, and it must trust the proxy's certificate: the host's network, and the CA
# bundle where Go, which `mc` is, is told to read it.
if [[ -z "${DOCKER_NETWORK:-}" && -n "${HTTPS_PROXY:-}" ]]; then
  DOCKER_NETWORK=host
  flags+=(-e HTTPS_PROXY)
  bundle="${SSL_CERT_FILE:-/root/.ccr/ca-bundle.crt}"
  if [[ -f "$bundle" ]]; then
    flags+=(-v "$bundle:/tmp/proxy-ca.crt:ro" -e SSL_CERT_FILE=/tmp/proxy-ca.crt)
  fi
fi

docker run --rm ${DOCKER_NETWORK:+--network "$DOCKER_NETWORK"} "${flags[@]}" \
  -v "$root/infra/storage:/storage:ro" --entrypoint /bin/bash "$image" /storage/minio-setup.sh
