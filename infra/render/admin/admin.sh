#!/bin/sh
# The database work of the hosted demo, run as a one-off job on pm-demo-admin, inside Render:
#
#     sh /admin/admin.sh create | roles | seed | age | save | reset | drop-data
#
# DEMO_ADMIN_DATABASE_URL is the owner's internal address of the instance. The job alone holds it:
# it is set on the service just before the job is created and removed right after
# (scripts/demo/demo.py). Passwords come from the environment and are never an argument or a line
# of the log. Demo profile only.
set -eu

[ "${DEPLOYMENT_PROFILE:-}" = demo ] || { echo "Not a demo deployment: nothing done." >&2; exit 1; }
: "${DEMO_ADMIN_DATABASE_URL:?set for this job only}"
HERE=$(dirname "$0")
SCRIPTS=${DEMO_SCRIPTS:-$HERE}

# postgresql://user:password@host[:port]/database, taken apart so that nothing reaches `ps`.
rest=${DEMO_ADMIN_DATABASE_URL#*://}
credentials=${rest%@*}
address=${rest##*@}
export PGUSER="${credentials%%:*}"
export PGPASSWORD="${credentials#*:}"
hostport=${address%%/*}
export PGHOST="${hostport%%:*}"
case $hostport in *:*) export PGPORT="${hostport##*:}" ;; esac
HOME_DATABASE=${address#*/}
HOME_DATABASE=${HOME_DATABASE%%\?*}
# "already a member" and "does not exist, skipping" are no news.
export PGOPTIONS="--client-min-messages=warning"

TENANT=10000000-0000-4000-8000-000000000001
# What a copy does not carry: who may connect (infra/neon/01-app-roles.sql, 02-keycloak-role.sql).
APP_CONNECTS="pm_app, pm_relay, pm_timer, pm_auditor, pm_workflow_definer, pm_attachment_sweeper, pm_grant_definer, pm_identity, pm_installation_definer, pm_provisioning_definer, pm_notification_definer, pm_contract_definer, pm_roster_definer, pm_hse, pm_tender_party, pm_chat, pm_assistant_purge"
WAIT_SECONDS=${DEMO_WAIT_SECONDS:-180}

sql() { # database, statements
  database=$1
  shift
  printf '%s\n' "$@" | psql -X -q -t -A -v ON_ERROR_STOP=1 -d "$database" -f -
}
exists() { [ "$(sql "$HOME_DATABASE" "SELECT count(*) FROM pg_database WHERE datname = '$1';")" = 1 ]; }
owner_of() { case $1 in app*) echo pm_migrator ;; *) echo keycloak ;; esac; }
member() { sql "$HOME_DATABASE" "GRANT $1 TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;" >/dev/null; }

# The mark of a demo is in the data, not in a name: the demo's own tenant.
is_demo() {
  found=$(sql "$1" "SELECT set_config('app.tenant_id', '$TENANT', false);" \
    "SELECT name FROM tenants WHERE id = '$TENANT';" | tail -n 1)
  [ "$found" = "Cedar Plateau (demo)" ]
}

# Suspending a service is not immediate: a copy waits until no session is left.
wait_until_free() {
  list=$(printf "'%s'," "$@")
  waited=0
  while :; do
    open=$(sql "$HOME_DATABASE" "SELECT count(*) FROM pg_stat_activity WHERE datname IN (${list%,}) AND pid <> pg_backend_pid();")
    [ "$open" = 0 ] && return 0
    if [ "$waited" -ge "$WAIT_SECONDS" ]; then
      echo "$open sessions are still open on $* after ${WAIT_SECONDS} s: is a service still running?" >&2
      exit 1
    fi
    sleep 2
    waited=$((waited + 2))
  done
}

copy() { # source, new database
  sql "$HOME_DATABASE" "DROP DATABASE IF EXISTS $2 WITH (FORCE);" \
    "CREATE DATABASE $2 TEMPLATE $1 OWNER $(owner_of "$1");" \
    "REVOKE CONNECT ON DATABASE $2 FROM PUBLIC;"
}
replace() { # new database, the name it takes
  sql "$HOME_DATABASE" "DROP DATABASE IF EXISTS $2 WITH (FORCE);" "ALTER DATABASE $1 RENAME TO $2;"
}

case ${1:-} in
create)
  for database in app keycloak; do
    exists "$database" || sql "$HOME_DATABASE" "CREATE DATABASE $database;"
  done
  ;;
roles)
  PGDATABASE=app psql -X -q -v ON_ERROR_STOP=1 -f "$SCRIPTS/01-app-roles.sql"
  PGDATABASE=keycloak psql -X -q -v ON_ERROR_STOP=1 -f "$SCRIPTS/02-keycloak-role.sql"
  ;;
seed)
  : "${DEMO_ISSUER:?the sign-in address of the demo}"
  member pm_migrator
  if is_demo app; then
    echo "The demo project is there already."
  else
    psql -X -q -v ON_ERROR_STOP=1 -v issuer="$DEMO_ISSUER" -d app -f "$SCRIPTS/seed.sql"
  fi
  ;;
age)
  member pm_migrator
  is_demo app || { echo "The database app does not hold the demo: nothing changed." >&2; exit 1; }
  psql -X -q -t -A -v ON_ERROR_STOP=1 -d app -f "$SCRIPTS/age.sql"
  ;;
save)
  member pm_migrator
  member keycloak
  is_demo app || { echo "The database app does not hold the demo: nothing saved." >&2; exit 1; }
  wait_until_free app keycloak
  # Both copies are whole before an old one goes: a failed save leaves the last prepared state.
  for database in app keycloak; do copy "$database" "${database}_next"; done
  for database in app keycloak; do replace "${database}_next" "${database}_prepared"; done
  echo "Saved."
  ;;
reset)
  member pm_migrator
  member keycloak
  for database in app keycloak; do
    exists "${database}_prepared" || { echo "No prepared state: run save first." >&2; exit 1; }
  done
  is_demo app_prepared || { echo "The prepared state is not the demo's: nothing done." >&2; exit 1; }
  if exists app; then
    is_demo app || { echo "The database app does not hold the demo: nothing done." >&2; exit 1; }
  fi
  wait_until_free app keycloak app_prepared keycloak_prepared
  for database in app keycloak; do copy "${database}_prepared" "${database}_next"; done
  replace app_next app
  sql "$HOME_DATABASE" "GRANT CONNECT ON DATABASE app TO CURRENT_USER, $APP_CONNECTS;"
  replace keycloak_next keycloak
  sql "$HOME_DATABASE" "GRANT CONNECT ON DATABASE keycloak TO CURRENT_USER, keycloak;"
  echo "Back to the prepared state."
  ;;
drop-data)
  # For a release whose migrations cannot be applied to what is there: the product's data and the
  # prepared state go, Keycloak stays. Create, roles, migrate, seed, data.py and save follow.
  member pm_migrator
  if exists app; then
    is_demo app || { echo "The database app does not hold the demo: nothing done." >&2; exit 1; }
  fi
  sql "$HOME_DATABASE" "DROP DATABASE IF EXISTS app WITH (FORCE);" \
    "DROP DATABASE IF EXISTS app_prepared WITH (FORCE);"
  ;;
*)
  echo "usage: admin.sh create | roles | seed | age | save | reset | drop-data" >&2
  exit 2
  ;;
esac
