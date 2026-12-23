#!/bin/sh
# Provisions the key store of one installation. Runs inside the store's container, which has the
# `bao` client. BAO_ADDR and BAO_CACERT come from the environment, and the administrator token from
# `bao login` (kept in $HOME, which is in memory) or BAO_TOKEN.
#
#   provision.sh setup               mounts, master keys and policies; safe to run again
#   provision.sh token <policy>      prints a new renewable token for one policy
#   provision.sh operator            creates or re-keys the operator login; the password is read
#                                    from standard input
#   provision.sh reset-session-key   replaces the session master key (after a restore); if it
#                                    stops half-way, run it again
#   provision.sh snapshot            writes a snapshot to standard output; the backup token is read
#                                    from standard input
set -eu

mount="${KEY_STORE_MOUNT:-transit}"
policies="$(dirname "$0")/policies"

missing() { ! bao read "$1" >/dev/null 2>&1; }

create_master_key() {
  bao write "$mount/keys/$1" type=aes256-gcm96 derived=true >/dev/null
}

setup() {
  for path in "$mount" "$mount-signing"; do
    if missing "sys/mounts/$path"; then
      bao secrets enable -path="$path" transit >/dev/null
    fi
  done
  # Using a key that does not exist must never create it.
  bao write "$mount/config/keys" disable_upsert=true >/dev/null
  for key in pm-session-kek pm-person-data-kek; do
    if missing "$mount/keys/$key"; then
      create_master_key "$key"
    fi
  done
  # Readiness reads this key to prove that the signing mount and its policy are in place.
  if missing "$mount-signing/keys/pm-sign-readiness"; then
    bao write "$mount-signing/keys/pm-sign-readiness" type=ed25519 >/dev/null
  fi
  for name in pm-sessions pm-person-data pm-backup pm-operator; do
    sed -e "s#\"transit/#\"$mount/#" -e "s#\"transit-signing/#\"$mount-signing/#" \
      "$policies/$name.hcl" | bao policy write "$name" - >/dev/null
  done
  if ! bao read sys/auth/userpass >/dev/null 2>&1; then
    bao auth enable userpass >/dev/null
  fi
  echo "Key store provisioned (mounts $mount and $mount-signing)."
}

case "${1:-}" in
  setup) setup ;;
  token)
    # Periodic and orphan: it lives as long as it is renewed, and survives the administrator token.
    bao token create -orphan -period=768h -policy="${2:?policy name}" -field=token
    ;;
  operator)
    bao write auth/userpass/users/pm-operator password=- token_policies=pm-operator \
      token_ttl=1h token_max_ttl=1h >/dev/null
    echo "Operator login pm-operator is set."
    ;;
  reset-session-key)
    # A run that stopped after the delete finds no key and only creates it.
    if ! missing "$mount/keys/pm-session-kek"; then
      bao write "$mount/keys/pm-session-kek/config" deletion_allowed=true >/dev/null
      bao delete "$mount/keys/pm-session-kek" >/dev/null
    fi
    create_master_key pm-session-kek
    echo "Session master key replaced. Now run, in the API image: node dist/modules/auth-session/cli/rotate-session-key.js <tenant uuid>, then restart the API."
    ;;
  snapshot)
    BAO_TOKEN="$(cat)"
    export BAO_TOKEN
    bao token renew >/dev/null
    bao operator raft snapshot save /dev/stdout
    ;;
  *)
    echo "usage: $0 setup | token <policy> | operator | reset-session-key | snapshot" >&2
    exit 64
    ;;
esac
