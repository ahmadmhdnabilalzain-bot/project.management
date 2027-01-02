# Notifications

The in-app notifications of ADR-0015: the type registry, the tables, the planner that writes them
the feed that reads them and its HTTP routes (P-NTF1). The planner is registered with the worker
through `registration.ts`, which also gives the feed its types and record sources. Blockers and submittals
register theirs in `modules/notification-sources.ts`.

## What is here

| Path                                 | Job                                                                          |
| ------------------------------------ | ---------------------------------------------------------------------------- |
| `domain/notification-class.ts`       | The classes and their locks (ADR-0015 D4).                                   |
| `domain/notification-type.ts`        | `defineNotificationType` and the registry. A bad declaration fails start-up. |
| `ports.ts`                           | What a registering module supplies: its recipients and `describe`.           |
| `persistence/notification.schema.ts` | The tables and their row security.                                           |
| `planner/notification-planner.ts`    | The consumer: one event, at most one row per person.                         |
| `types/`                             | The types of the approval engine: a step assigned, a record returned/closed. |
| `seat-reader.ts`                     | What a person may do on a project, for a `describe` port.                    |
| `feed/notification-feed.ts`          | List, unread count, mark one and mark all as read.                           |

The route contracts are in `packages/contracts/src/notifications/`, so that the web app
(`apps/web/src/features/notifications/`) uses the same ones. The list takes `?language=en|ar` for
the language the screen is in; without it the person's stored language is used. A `deepLink` must
be the address of the web screen; the web shows no link for one it has no screen for.

## My Work

`my-work/` serves `GET /v1/me/work-items` and `/counts` (ADR-0015 D2) over the engine's work items,
which the workflow module reads for it (`openWorkItems`). Work items are private to a project, so
each of the person's projects is read in the scope of their seat there. An item is listed and
counted only if the `describe` port of its record type shows the record to them now. The order is
due date first, none last, then id, so overdue items lead and a page cannot move when one becomes
overdue. A count looks at the first 100 items and stops at 99 (`capped`).

Work that is no engine step comes through a `WorkSource` port (`ports.ts`), which the owning module
supplies in `modules/notification-sources.ts`: a submittal sent back waits for those of the
submitting company who may resubmit (`submittals/returned-work.ts`).

Not built yet: acknowledge, delegation, "waiting on others", due dates of returned records, and the
rebuild and drift job (slice 6).

## Rules a type must keep

- Params are at most 1 KB, and each has a kind from a closed list (`domain/notification-params.ts`):
  `record_ref`, `date`, `small_count` (0 to 999), or a `z.enum` naming its closed set of catalogue keys. Free text, names and amounts
  have no kind.
- A title in English and Arabic, with `{param}` placeholders only. Plural forms arrive with the
  shared message catalogue.
- No commercial type yet. A status notice about a payment claim with no amount is allowed (L-062).

## How the planner decides

For each event it asks every type of that event for its recipients, then drops a person who was
removed, muted that optional class, or may not see the record (`describe` of the record type,
registered by the owning module; no port means nobody). Build the ports with
`createRecordDescribers(recordTypes, ports)`: a named record type with no port stops start-up, and
so does a switched-on record type of the approval engine (RULINGS §16).

A returned or closed record is told to whoever sent it, which the planner reads with
`workflow_instance_submitters` (it binds no organisation, so it cannot read the instance). A
withdrawal tells nobody. Review reminders, breaches and escalations have no type yet: a submittal
has no review due date.
An event for a type it does not know is counted (`no_describer`) and logged by type only. Two types for one person make one row, of
the stronger class. If `describe` fails, the delivery fails and is retried.

The worker runs the planner from `registration.ts`, which also gives the feed its types and ports.
A `describe` port opens its own transaction while a delivery holds one, so the worker refuses to
start with a pool that the planner's deliveries could fill (`assertPoolFits`).

A record type of a switched-off module is neither planned (`module_off`) nor listed or counted.

## How the feed reads

Every answer asks `describe` again, per record type, at most 100 records a call. A record the reader may no
longer open, or a port that fails, leaves the entry out of the list and of the count. A page can
therefore be short. The count stops at 99 (`capped`) and reads at most 500 unread rows; past
that it is a lower bound.

## Who can see a row

A row about a project is listed, counted and marked only while the reader's organisation reads that
project: `active` or `suspended`, with a user login (RULINGS §15). An invited, removed or
soft-deleted participation hides the rows; they come back, still unread, if it becomes active.
Rows without a project are not affected. A suspended organisation reads its rows and marks none:
every write answers 403 (RULINGS §15). "Mark all read" names the company the screen showed, and
answers 409 when the person acts for another one by then.

Preferences and settings are read with the tenant alone, and written only by their own person.

Read and update a notification through `withScope` with `partyOrgId` and `principalKeys: ['user:<id>']`. Without
both, the database returns nothing.

## Troubleshooting

| Symptom                                       | Cause and fix                                                                                                                                                                   |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No notification arrives                       | Read `notification_suppressed_total` by `reason`: `no_describer`, `module_off`, `authz_denied`, `muted` or `inactive_recipient`. With no count, the step has no open work item. |
| Start-up fails with `Notification type "..."` | The message names the rule that the declaration breaks.                                                                                                                         |
| A recipient sees an empty feed                | The scope lacks `partyOrgId` or the `user:` key, the person now acts for another organisation than the row was made for, or that organisation no longer reads the project.      |
| Permission denied on update                   | Only `read_at` may change.                                                                                                                                                      |

## Test

```sh
pnpm --filter @pm/api exec vitest run notification   # the row-security test needs Docker
```

## Mail

A notification also goes by mail when its class is mailed by default and its person did not turn
the mail off. The two channels are separate (ADR-0015 D4): muting a class in the application does not
stop its mail, and the other way round. `mail/` holds all of it.

```text
planner -> notification + notification_delivery + notification_mail.requested.v1   (one transaction)
        -> notifications.mail: may they still see it? -> address from the identity provider -> SMTP
```

- Off unless `NOTIFICATION_MAIL_APP_URL` is set on the worker, with `MAIL_SMTP_HOST`,
  `NOTIFICATION_MAIL_ISSUER`, `NOTIFICATION_MAIL_DIRECTORY_URL`, `NOTIFICATION_MAIL_CLIENT_ID` and
  `NOTIFICATION_MAIL_CLIENT_SECRET`. A half-set group is logged as `MAIL_HALF_SET`.
- The client needs a service account, the `realm-management` role `view-users`, and the built-in
  default client scope `kc-admin-api`. Without the scope Keycloak 26.8.2 and later answers 401.
  Nothing else: no browser flow.
- While mail is off or half set, a waiting mail stays `queued` (`MAIL_NOT_CONFIGURED`) and asks again
  every 15 minutes without spending an attempt. After a day it ends as `too_old`.
- The mute is asked again when the mail leaves.
- No address is stored. The delivery row holds ids only.
- The mail names the kind of record, its reference, project and due date. Never its title.

| Symptom                     | Look at                                                                     |
| --------------------------- | --------------------------------------------------------------------------- |
| Nothing is sent             | `notification_delivery` has no rows: mail is off. Log code `MAIL_HALF_SET`. |
| `suppress_reason` is set    | `not_visible`, `too_old`, `muted`, `no_address`, `bad_link`: not an error.  |
| `MAIL_DIRECTORY_REFUSED`    | The client's role or its `kc-admin-api` scope is missing (see above).       |
| `MAIL_DIRECTORY_UNREADABLE` | The identity server answered in a form we do not know.                      |
| `failure_code` is set       | `MAIL_*`. A retried one stays `queued` and ends in the dead letters.        |
