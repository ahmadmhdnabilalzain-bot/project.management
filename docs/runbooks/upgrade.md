# Upgrade an installation

Use this to move an installation that holds data to a newer release. The full procedure for client
copies (maintenance page, smoke test, way back) is in
[release and client copies](../design/release-and-client-copies.md), §3. This page holds the order
that an upgrade must keep.

## Order

1. Check that the installation is healthy and that the new release accepts an upgrade from the
   running one (`minUpgradeFrom` in the release manifest).
2. Show the maintenance page. Stop the API, the relay, the worker and Keycloak. The web and the
   proxy may stay up only to serve that page.
3. Back up the application database **and** the sign-in (Keycloak) database, and record the
   recovery point. Keycloak is stopped first so that no sign-in change is lost by a restore.
4. Run the database role script, then the migrations: the release's own first, then the client
   copy's. Never the migrations before the script.
5. Start Keycloak, the API, the relay, the worker and the web with the new images, still behind the
   maintenance page.
6. Smoke test: health, version, sign-in, one read in each enabled module, and that one company
   cannot read another's records. Open one record that existed before the upgrade.
7. Remove the maintenance page. Record the client, the version, the time and the result.

The repository does not ship a maintenance page or a release manifest yet. Until it does, show the
page at the installation's proxy and agree the starting release by hand.

## The way back

Down migrations are not written. Going back to the old images alone is allowed only when every
release since the running one, and the client migrations in that range, are marked safe for it
(`codeRollbackSafe`). Otherwise restore both databases into **new** instances and point the old
release at them. Do this while the maintenance page is still up: once it is removed, fix forward.

## The role script comes first

A release may add a database role. The migrations grant to roles and do not create them, so a
migration that needs a missing role fails. The release of `2b20d87c` adds `pm_chat`.

Run [`infra/neon/01-app-roles.sql`](../../infra/neon/01-app-roles.sql) of the **new** release as an
administrator, connected to the application database. Its header lists the variables it needs.

> The script sets the password of every login role from those variables each time it runs. Give it
> the passwords the installation already uses, or the running services can no longer sign in to
> the database.

If the migrations have already failed on a missing role, run the script and then the migrations
again. The log of the failed run names the role.

## The sign-in of an existing installation

A realm that already exists does not change by importing it again, so an upgrade does not bring the
second factor by itself. Before people are let back in, do the steps under "A realm that already
exists" in [the second factor](second-factor.md) by hand, give the worker and the API their identity
settings, and try it with a test person. Until then nobody is asked for a second factor.

## The key store

Upgrade without restarting the key store. A restarted store starts sealed, and the installation
does not work until the key holders unseal it ([key store](../../infra/key-store/README.md)).

## What was tried

On the proof set-up (Docker Compose, one machine), with data:

- 1 January 2027, `e616fd82` to `2b20d87c`: no table lost, no row count changed, and the earlier
  records opened. Without the new role script the migrations failed, which was seen on a
  code-identical commit.
- 2 January 2027, `2b20d87c` to `29ebb675` (a release candidate, migrations 0109 to 0119):
  `infra/neon/01-app-roles.sql`, then the migrations; no earlier table changed its row count.
- 2 January 2027, `449da131d` to package 5 with its review fixes (`152086d72`), by
  `scripts/release/rehearse.py`: the product stopped, 206 tables and 553 rows backed up, upgraded
  with no table or row lost; then the dump restored into a new database instance, all 206 tables as
  before, and the old images read the earlier records.

In the first two, only the API, the relay, the worker and the web were restarted. **Not proven:** stopping
and starting Keycloak with a new image, restoring the sign-in database, the maintenance page, client
migrations, the Helm chart and a hosted database.
