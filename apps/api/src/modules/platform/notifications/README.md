# Notifications

The in-app notifications of ADR-0015: the type registry, the tables, the planner that writes them
the feed that reads them and its HTTP routes (P-NTF1). The planner is registered with the worker
through `registration.ts`, which also gives the feed its types and record sources. No module
registers a record type yet, so nothing is planned or shown.

## What is here

| Path                                 | Job                                                                          |
| ------------------------------------ | ---------------------------------------------------------------------------- |
| `domain/notification-class.ts`       | The classes and their locks (ADR-0015 D4).                                   |
| `domain/notification-type.ts`        | `defineNotificationType` and the registry. A bad declaration fails start-up. |
| `ports.ts`                           | What a registering module supplies: its recipients and `describe`.           |
| `persistence/notification.schema.ts` | The tables and their row security.                                           |
| `planner/notification-planner.ts`    | The consumer: one event, at most one row per person.                         |
| `types/`                             | The declared types. So far `workflow.step_assigned`.                         |
| `feed/notification-feed.ts`          | List, unread count, mark one and mark all as read.                           |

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
`createRecordDescribers(recordTypes, ports)`: a registered record type with no port stops start-up.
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
