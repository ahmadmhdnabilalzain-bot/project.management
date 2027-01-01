# People held for a subcontractor when the main contractor is replaced

Status: **proposal, not built and not decided.** It answers the known limit named in the party
hand-over design (P-HANDOVER). The leader decides.

## What happens today

A record-only subcontractor's people and papers are held by a main contractor: `worker`,
`project_person`, `person_record`, `person_document` and, for the company itself,
`company_document`. Each row names its holder (`owner_org_id`), and row security asks nothing but
"is the caller's company the holder". The rule that a holder must be the main contractor of a
project the subcontractor is on is checked when a row is made, never when it is read.

So, after a main contractor is removed from a project and replaced:

- its HR officer and timekeeper keep reading every one of those papers, passports included, for as
  long as the company has an appointment anywhere in the installation that is active or suspended
  (without one, its company roles stop counting and it reads nothing);
- the new main contractor sees none of it and enters the people again.

## Proposal

Decide per subcontractor, in the transaction that removes the main contractor:

1. **The old holder is still main contractor on a live project that the subcontractor is on.**
   Nothing changes. These are its working records there. The new main contractor makes its own.
2. **No such project is left.** The old holder's records of that subcontractor are **closed**: a
   `closed_at` on `person_record` and `company_document`, and a restrictive policy that hides a
   closed record, with its documents, from the running application. Retention and purge go on
   reaching them. The new main contractor enters the people again.

Closing rather than moving, because:

- moving a passport from one company to another is a disclosure that needs its own lawful ground,
  which the subcontractor, not the platform, would have to give (question for counsel);
- a document number is sealed under a key of the holder, so moving means opening and sealing every
  number again, in a step that has no user;
- entering the people again is some hours of work, once, and it is also a check that they are still
  on site.

## What it costs, and what stays open

- A new column, a policy on two tables, and a step in the removal transaction.
- The same question for a subcontractor that later gets a login: it could then hold its own, and
  what the main contractor entered should close in the same way.
- Attendance already recorded keeps its grants; it is evidence for pay and is not touched.
- Whether the subcontractor may ask for its people's records to be handed to the new main
  contractor instead. That would be an explicit, audited move, and a later slice.
