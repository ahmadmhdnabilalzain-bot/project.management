# Snags (M07-5a)

Design: `docs/design/04-quality.md` §2.8, §3.4.

- A snag is `open`, then `assigned`, `rectified`, `verified`, `accepted`. A failed check or
  acceptance puts it back to `open`.
- Assigning starts the approval engine's three steps (`04.snag`). Rectify, verify and accept are
  engine decisions; the read of a snag names the caller's open step.
- A repair needs a clean photo added by the repairing company after the assignment.
- A company without a sign-in is repaired by a main contractor (`fixingOrgId`).
- A snag goes on a drawing through the pin routes with record type `snag`; no position is stored
  here.
- Subcontractors have no sign-in (L-061), so AC-28 has no reader: their snags are handled by the
  main contractor.
- Waiving is not built: the permission catalogue gives no developer role `snag:close`.
