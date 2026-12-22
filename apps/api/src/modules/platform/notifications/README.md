# Notifications

The in-app notifications of ADR-0015: the type registry, the tables and the planner that writes
them (P-NTF1, parts 1 and 2). The read API (part 3) is not here yet, so nothing serves a row. The
planner is not registered with a worker yet either.

## What is here

| Path                                 | Job                                                                          |
| ------------------------------------ | ---------------------------------------------------------------------------- |
| `domain/notification-class.ts`       | The classes and their locks (ADR-0015 D4).                                   |
| `domain/notification-type.ts`        | `defineNotificationType` and the registry. A bad declaration fails start-up. |
| `ports.ts`                           | What a registering module supplies: its recipients and `describe`.           |
| `persistence/notification.schema.ts` | The tables and their row security.                                           |
| `planner/notification-planner.ts`    | The consumer: one event, at most one row per person.                         |
| `types/`                             | The declared types. So far `workflow.step_assigned`.                         |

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

The worker registers `notificationPlanner({ types, describers, metrics })` once a module supplies a
describer. A `describe` port opens its own transaction, so the pool must hold at least twice the
planner's concurrency.

## Who can see a row

Preferences and settings are read with the tenant alone, and written only by their own person.

Read and update a notification through `withScope` with `partyOrgId` and `principalKeys: ['user:<id>']`. Without
both, the database returns nothing.

## Troubleshooting

| Symptom                                       | Cause and fix                                                                                                                                                     |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No notification arrives                       | Read `notification_suppressed_total` by `reason`: `no_describer`, `authz_denied`, `muted` or `inactive_recipient`. With no count, the step has no open work item. |
| Start-up fails with `Notification type "..."` | The message names the rule that the declaration breaks.                                                                                                           |
| A recipient sees an empty feed                | The scope lacks `partyOrgId` or the `user:` key, or the person now acts for another organisation than the row was made for.                                       |
| Permission denied on update                   | Only `read_at` may change.                                                                                                                                        |

## Test

```sh
pnpm --filter @pm/api exec vitest run notification   # the row-security test needs Docker
```
