#!/usr/bin/env bash
# Run the API's configuration and module tests as a client's copy would run them (L-059).
#
#   scripts/ci/test_as_client_copy.sh
#
# A copy keeps its name and its switched-off modules in client/, and runs the same tests as the
# master: none of them may depend on that folder being empty. This writes such a folder, runs the
# tests, and removes what it wrote.
#
# In a real copy it does nothing. There the test parts read a folder like the master's, by
# apps/api/test/setup.ts, and src/config/client-folder.test.ts checks the copy's own client/.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
folder="${root}/client"

if [ "$(ls -A "${folder}")" != "README.md" ]; then
  echo "client/ is already a copy: the API test parts check it in client-folder.test.ts"
  exit 0
fi

trap 'rm -f "${folder}/settings.json" "${folder}/modules.json"' EXIT
cat > "${folder}/settings.json" <<'JSON'
{
  "schemaVersion": 1,
  "client": { "slug": "alpha", "displayName": { "en": "Alpha Developments", "ar": "ألفا للتطوير" } }
}
JSON
cat > "${folder}/modules.json" <<'JSON'
{ "schemaVersion": 1, "disabled": ["tendering"] }
JSON

# The words are filters on the paths of the test files. The later ones start processes of their
# own, which read client/ when a test forgets to hand them CLIENT_DIR.
cd "${root}"
pnpm --filter @pm/api exec vitest run \
  src/config src/modules test/app.test test/entry-points test/installation \
  test/module-switch test/workflow-module-switch test/tendering test/production-boot \
  test/render-blueprint test/background-processes test/first-admin-command \
  test/seal-key-command test/key-rotation test/key-escrow test/audit-verification \
  test/attachment-sweeper
