#!/bin/bash
# Local development and the hosted demo (scripts/demo/storage-setup.sh): makes the buckets, the application identities with the same policy
# documents deployments use, and the lifecycle rule. Safe to run again. Run by `make dev-up`.
set -euo pipefail

: "${BUCKET:?}" "${API_KEY:?}" "${API_SECRET:?}" "${UPLOAD_KEY:?}" "${UPLOAD_SECRET:?}"
: "${SWEEP_KEY:?}" "${SWEEP_SECRET:?}" "${DOCUMENT_KEY:?}" "${DOCUMENT_SECRET:?}"
: "${ANCHOR_BUCKET:?}" "${ANCHOR_KEY:?}" "${ANCHOR_SECRET:?}"

mc alias set dev "${MINIO_URL:-http://minio:9000}" "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null
mc mb --ignore-existing "dev/$BUCKET"
# Object lock can only be switched on when a bucket is made.
mc mb --ignore-existing --with-lock "dev/$ANCHOR_BUCKET"

identity() { # name key secret [bucket]
  # The image has no sed or grep: substitute and search with the shell.
  local policy
  policy="$(cat "/storage/$1-policy.json")"
  printf '%s\n' "${policy//__BUCKET__/${4:-$BUCKET}}" >"/tmp/$1-policy.json"
  mc admin user add dev "$2" "$3" >/dev/null
  mc admin policy create dev "pm-$1" "/tmp/$1-policy.json" >/dev/null
  # Attaching twice is an error, so look first.
  if [[ "$(mc admin user info dev "$2")" != *"pm-$1"* ]]; then
    mc admin policy attach dev "pm-$1" --user "$2" >/dev/null
  fi
  echo "identity pm-$1 ready"
}

identity api "$API_KEY" "$API_SECRET"
identity upload "$UPLOAD_KEY" "$UPLOAD_SECRET"
identity sweep "$SWEEP_KEY" "$SWEEP_SECRET"
identity document "$DOCUMENT_KEY" "$DOCUMENT_SECRET"
identity anchor "$ANCHOR_KEY" "$ANCHOR_SECRET" "$ANCHOR_BUCKET"
mc ilm rule import "dev/$BUCKET" </storage/lifecycle.json
echo "bucket $BUCKET ready"
