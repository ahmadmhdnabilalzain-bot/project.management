# Client decisions

`client-decisions` holds the log of what the client has to decide, with a date (design
`docs/design/client-decisions-and-owner-brief.md`, slice M17-1a). So far: drafts,
their options, links and files. Sending, deciding and overdue marks come with
M17-2a.

- A decision is a GRT record: the company that asks holds it, and nobody else
  sees a draft. Row security decides that; `decision.access.ts` adds the role.
- No field takes an amount. `hasCostIfLate` is the whole cost fact, and a file
  with prices gets no role.
- A record is linked, or named as the source, only by a person who may view it,
  by the rule of the module that owns it (`decision.references.ts`).
- The due date is typed with a reason. Deriving it from the programme is M17-2a.

| Symptom                                  | Where to look                                                                                                  |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `404` for a colleague of another company | Expected: they hold no grant on it.                                                                            |
| `422 DECISION_NOT_OPEN`                  | The decision is no longer a draft or returned.                                                                 |
| `422 REFERENCE_INVALID` on a link        | The record is missing or not viewable by this person; minutes, variations and deviations cannot be linked yet. |
