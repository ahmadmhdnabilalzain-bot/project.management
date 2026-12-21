#!/usr/bin/env bash
# Fail on fixable HIGH and CRITICAL vulnerabilities in the images we ship.
#
#   scripts/ci/scan_images.sh pm-api:ci pm-web:ci ...
#
# TRIVY_BIN overrides the trivy on PATH. Every image is scanned even after one fails,
# so one run reports everything. Exceptions live in .trivyignore.yaml and are checked
# by scripts/ci/check_trivyignore.py.
set -euo pipefail

if [ "$#" -eq 0 ]; then
  echo "usage: $0 IMAGE..." >&2
  exit 2
fi

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ignore=()
if [ -f "${root}/.trivyignore.yaml" ]; then
  ignore=(--ignorefile "${root}/.trivyignore.yaml")
fi

# Each report goes to the log and to this file: a scan that exits 0 and reports nothing
# has not scanned anything.
report="$(mktemp)"
trap 'rm -f "${report}"' EXIT

failed=()
for image in "$@"; do
  echo "== ${image}"
  if ! "${TRIVY_BIN:-trivy}" image --no-progress --scanners vuln \
    --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 "${ignore[@]}" "${image}" |
    tee "${report}" || [ ! -s "${report}" ]; then
    failed+=("${image}")
  fi
done

if [ "${#failed[@]}" -ne 0 ]; then
  echo "image scan FAILED (findings above, or the scan itself): ${failed[*]}" >&2
  exit 1
fi
echo "image scan: no fixable HIGH or CRITICAL findings"
