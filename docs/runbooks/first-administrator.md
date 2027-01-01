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

Run it **by hand in a terminal**, never as a job whose output is collected: the link is printed once
on standard output, and whoever reads it can become the administrator until it is used. Open a shell
in a running API container. On a cluster, for example:

```sh
kubectl exec -it deploy/<api deployment> -- bash
```

Use `bash`: the image's `sh` cannot read without echo.

Type the owner's connection string so that it stays out of the shell history and the process list:

```sh
read -rs -p 'Owner connection string: ' DATABASE_MIGRATION_URL && export DATABASE_MIGRATION_URL
```

Then, in the same shell:

```sh
node dist/modules/tenancy/cli/install-first-admin.js \
  --company "<host company>" --party-type developer \
  --display-name "<name>" --email <address>
```

In a checkout: `pnpm --filter @pm/api install:first-admin -- <the same flags>`.

When the work is done, run `unset DATABASE_MIGRATION_URL` and leave the shell.

`--party-type` is the host's kind: `developer`, `pmc`, `lead_consultant` or `mep_consultant`. A
company of that exact name that already exists becomes the host, if it is recorded as that kind.

The last line of the output is the link. Send it to the person by a private channel. It is shown
once and works once, for **72 hours**. Do not paste it into a ticket or a log.

After accepting, the person holds `tenant_admin` and `organisation_admin`, and sees no project data
until they are seated on a project. The audit chain records the invitation and the acceptance,
without the name or the address.

## Plant the key canary

Do this once, in the same shell. The canary is what proves after a restore that the keys open the
database. Until it is planted the command above warns "No key canary is planted".

The log line "The invitation of the first administrator is issued" carries `tenantId`:

```sh
node dist/platform/crypto/cli/key-canary.js plant <tenantId>
node dist/platform/crypto/cli/key-canary.js check <tenantId>
```

More in the [key store runbook](../../infra/key-store/README.md), section 8.

## Fill the lists

An installation also needs its site trades, its staff-document catalogue and its site checklists.
Without them, for example, nobody can be added to a site roster. In the same shell, first see what
the command would add, then add it:

```sh
node dist/installation-setup/cli/install-lists.js
node dist/installation-setup/cli/install-lists.js --execute
```

In a checkout: `pnpm --filter @pm/api install:lists -- --execute`.

It needs no link to be accepted first. Run it again after an upgrade: it adds what the new release
ships. It leaves the rows the company has changed, with one exception: a staff-document requirement
that states a law is taken over, and a document type the company had switched off is switched on
again where a law needs it. A run that changes something is in the audit chain as
`installation.lists_filled`. A warning that names codes means the company already uses them for rows
of its own, or for a trade under other names, so the shipped rows were left out.

| Exit code | Meaning |
| --- | --- |
| 0 | done, or the dry run is reported |
| 1 | refused, nothing changed: `NO_INSTALLATION`, `NO_HOST_COMPANY` or `MANY_TENANTS` |
| 2 | bad flags, bad configuration, or a failure: fix what the log names, and run again |

## A project, its companies and their people

The host's administrator does this, in this order. Projects, companies, invitations, appointments and
seats have no screens yet: until they do, each step is a request to the API by the signed-in
administrator, in the form shown under [The stage of the project](#the-stage-of-the-project).
`apps/web/story/proof/setup.spec.ts` sends all of them.

1. **Project.** Create it. The host company takes part in it from the start.
2. **Company.** Put each other company on record. A company that is on record only (a
   subcontractor) has no login and no seats.
3. **Appointment.** Appoint the company to the project.
4. **Invitation.** Invite the company's administrator, and pass on the link.
5. **Activation.** Activate the appointment once the administrator has signed in. A company whose
   administrator had already signed in is active at once.

The list of a project's companies shows what each `invited` appointment waits for: `acceptance`
(the administrator has not signed in) or `activation` (step 5 is due).

A guest company's roles count only while it is appointed to a project. An administrator who signs in
before that is told "Your company is not appointed to a project", and nothing of the company opens
until the appointment is made.

### Who seats whom

| Person | Invited by | Seated and given roles by |
| --- | --- | --- |
| Of the host company | the host's administrator | the host's administrator |
| Administrator of another company | the host's administrator | the host's administrator |
| Anybody else of another company | that company's administrator | that company's administrator |

One kind of role is the company's own to give: a role that opens money, which shows a contract
value, a certified amount, a price, a payment, a budget or a wage (project manager, quantity
surveyor, commercial manager, finance manager and others). The host's administrator is refused such a
role for a person of another company. For that company's first administrator, who may not take it
either, a second administrator of the company gives it.

Nobody gives or takes their own role. The one exception: while the host has only one administrator
who has signed in, that person may seat themselves, and end that seat. The audit entry says so.

The host's administrator may take anybody off a project; that company's administrators are told.
A company's own administrator takes its people off too, but not while a person is the only one who
can act on an open review step: have the step reassigned first. Removing a member from a company
ends their seats and staff roles there, with the same rule.

### Work packages and locations

Import them before anybody gets a role that is limited to a location or a work package (a resident
engineer, a site engineer): such a role cannot be given before they exist. See
[structure import](project-structure-import.md).

### The stage of the project

A new project is not yet in construction, and submittals and requests for information are refused
until it reaches the award. A project already on site is moved once, to the stage it is really at.
There is no screen for this yet.

The tenant administrator may not do it. The client's side does: a person of the developer or its
project manager with the role `tender_employer_representative`. On a project without a developer
side, the design manager of the lead consultant that hosts it does.

That person signs in, opens the browser's console on the installation's own address, and sends:

```js
await fetch('/api/v1/projects/<project id>/stage/open', {
  method: 'POST',
  credentials: 'same-origin',
  headers: {
    'Content-Type': 'application/json',
    'X-PM-CSRF': '1',
    'Idempotency-Key': `"${crypto.randomUUID()}"`,
  },
  body: JSON.stringify({
    stage: 'construction',
    reason: 'The works were on site before the system.',
    evidence: { kind: 'contract', id: '<id of the record that shows it>' },
  }),
}).then(async (answer) => [answer.status, await answer.text()]);
```

`200` means the stage moved. The evidence is recorded with the change; the id must be a UUID, and no
check looks the record up today.

## A mistyped company or person name

Before anybody has signed in, run the first command again with the right names and
`--correct-names`:

```sh
node dist/modules/tenancy/cli/install-first-admin.js --correct-names \
  --company "<right company name>" --party-type developer \
  --display-name "<right name>" --email <address>
```

It renames the company and the person, issues a new link and ends the earlier one. The correction is
in the audit chain as `installation.names_corrected`. The company kind is not corrected this way.
Once anybody has signed in, the command changes no name.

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
| `REQUEST_DIFFERS` | an earlier run used another company or person name: use those, or `--correct-names` |
| `COMPANY_TYPE_DIFFERS` | the company of that name is recorded as another kind: use its `--party-type` |
| `ADMIN_REMOVED` | the only administrator was removed, and the command cannot bring one back |
| `MANY_TENANTS` | the database is not a one-client installation |

A failure after the records are made (the key store is sealed, say) leaves a person without a link.
That is safe: nobody can sign in as them. Fix the cause and run the command again.

## A lost administrator

Not built yet. The command refuses as soon as an administrator has a login, or when the only
administrator was removed.
