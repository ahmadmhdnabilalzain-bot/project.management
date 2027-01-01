# Upgrade an installation

Use this to move an installation that holds data to a newer release. The full procedure for client
copies (maintenance page, smoke test, way back) is in
[release and client copies](../design/release-and-client-copies.md), §3. This page holds the order
that an upgrade must keep.

## Order

1. Stop the API, the relay and the worker.
2. Back up the application database and the sign-in database.
3. Run the database role script, then the migrations. Never the other way round.
4. Start the API, the relay, the worker and the web with the new images.
5. Check that the API is ready, and open one record that existed before the upgrade.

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

## The key store

Upgrade without restarting the key store. A restarted store starts sealed, and the installation
does not work until the key holders unseal it ([key store](../../infra/key-store/README.md)).

## What was tried

On 1 January 2027 an installation of `e616fd82` with data was upgraded to `2b20d87c` on the proof
set-up (Docker Compose, one machine): no table lost, no row count changed, and the earlier records
opened. Without the new role script the migrations failed, which was seen on a code-identical
commit. The Helm chart and a hosted database are **not proven**.
