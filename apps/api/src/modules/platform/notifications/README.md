# Notifications

The in-app notifications of ADR-0015. This is part 1 of P-NTF1: the type registry and the tables.
The planner consumer (part 2) and the read API (part 3) are not here yet, so nothing writes or
serves a row.

## What is here

| Path                                 | Job                                                                          |
| ------------------------------------ | ---------------------------------------------------------------------------- |
| `domain/notification-class.ts`       | The classes and their locks (ADR-0015 D4).                                   |
| `domain/notification-type.ts`        | `defineNotificationType` and the registry. A bad declaration fails start-up. |
| `ports.ts`                           | What a registering module supplies: its recipients and `describe`.           |
| `persistence/notification.schema.ts` | The tables and their row security.                                           |

## Rules a type must keep

- Params are at most 1 KB, and each has a kind from a closed list (`domain/notification-params.ts`):
  `record_ref`, `catalogue_key`, `date` or `small_count` (0 to 999). Free text, names and amounts
  have no kind.
- A title in English and Arabic, with `{param}` placeholders only. Plural forms arrive with the
  shared message catalogue.
- No commercial type yet. A status notice about a payment claim with no amount is allowed (L-062).

## Who can see a row

Preferences and settings are read with the tenant alone, and written only by their own person.

Read and update a notification through `withScope` with `partyOrgId` and `principalKeys: ['user:<id>']`. Without
both, the database returns nothing.

## Troubleshooting

| Symptom                                       | Cause and fix                                                                                                               |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Start-up fails with `Notification type "..."` | The message names the rule that the declaration breaks.                                                                     |
| A recipient sees an empty feed                | The scope lacks `partyOrgId` or the `user:` key, or the person now acts for another organisation than the row was made for. |
| Permission denied on update                   | Only `read_at` may change.                                                                                                  |

## Test

```sh
pnpm --filter @pm/api exec vitest run notification   # the row-security test needs Docker
```
