# The first administrator

A new installation is empty, and nobody can sign in. An operator runs one command. It makes the
host company and the first administrator, and prints an invitation link. The person opens the link
and signs in with the invited address, like anyone else (ADR-0011 D7).

## Before

- The database is migrated, and the role script has been run since this role was added
  (`pm_provisioning_definer`).
- The person can sign in at the identity provider with a **verified** address.
- Run it where the API runs, with the API's own environment, and add for this command only:

| Variable | Value |
| --- | --- |
| `DATABASE_MIGRATION_URL` | the `pm_migrator` login, on a direct (not pooled) connection; in production its URL needs `sslmode=verify-full` |

`PUBLIC_ORIGIN` is already part of the API's environment. The link starts with it.

So are the key provider settings, and the command needs them: it encrypts the person's data. On
the demo these are `CRYPTO_KEY_PROVIDER=development` and `CRYPTO_DEV_ROOT_KEY`, the same two
values as the API's; with another root key the API cannot read what the command wrote.

## Run

In the API image:

```sh
DATABASE_MIGRATION_URL=<owner connection> node dist/modules/tenancy/cli/install-first-admin.js \
  --company "<host company>" --party-type developer \
  --display-name "<name>" --email <address>
```

In a checkout: `pnpm --filter @pm/api install:first-admin -- <the same flags>`.

`--party-type` is the host's kind: `developer`, `pmc`, `lead_consultant` or `mep_consultant`. A
company of that exact name that already exists becomes the host.

The last line of the output is the link. Send it to the person by a private channel. It is shown
once and works once, for **72 hours**. Do not paste it into a ticket or a log.

After accepting, the person holds `tenant_admin` and `organisation_admin`, and sees no project data
until they are seated on a project. The audit chain records the invitation and the acceptance,
without the name or the address.

## The link expired, or the address was wrong

Run the same command again, with the same company and person name. It issues a new link and ends
the earlier one. The address may differ.

## Exit codes

| Code | Meaning | What to do |
| --- | --- | --- |
| 0 | done | send the link |
| 1 | refused, nothing changed; the log line names the reason | see below |
| 2 | bad flags, bad configuration, or a failure | fix what the log names, and run again |

| Reason | What it means |
| --- | --- |
| `ADMIN_EXISTS` | an administrator already has a login: invite further people from the product |
| `REQUEST_DIFFERS` | an earlier run used another company or person name: use those |
| `MANY_TENANTS` | the database is not a one-client installation |

A failure after the records are made (the key store is sealed, say) leaves a person without a link.
That is safe: nobody can sign in as them. Fix the cause and run the command again.

## A lost administrator

Not built yet. The command refuses as soon as an administrator has a login.
