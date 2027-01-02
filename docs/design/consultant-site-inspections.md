# Consultant site inspections (L61-SITE)

The owner asked that the consultant can record its own site inspections, for example a weekly
look at a concrete slab, with everything it saw (L-061). This is not an inspection request (WIR):
nobody asks for it, nothing is approved by it, and the contractor's work is not held.

## Decision

It is a form, not a new module. The product ships one template, `consultant.site_inspection`, on
the forms builder ([forms-builder.md](forms-builder.md)). Drafts, signature, corrections, photos,
numbering and audit come with it, and an installation can publish its own version.

| Part | Content |
| --- | --- |
| Details | Area (the primary location), date (not in the future), what was inspected |
| Findings | A repeating list: what was seen, observation or action required, what has to be done, up to 10 photos |
| Outcome | Satisfactory, with comments, or unsatisfactory; remarks; the inspector's signature |

## Who does what

- **Fills in:** the consultant's resident engineer, inspector and HSE adviser. Their roles gain
  `form_submission:create`, `edit`, `submit`, `export` and `withdraw`.
- **Reads, once submitted:** the client side, the other consultants, and the main contractor when
  the project has exactly one with a sign-in.
- **Drafts** stay with the consultant's company.

## Several main contractors

A form has no field that names a company, so nothing says whose work was looked at. Sending it to
all of them could show one contractor the findings on another, so it goes to none, and the form says
so to the person filling it in. Naming the contractor needs a company field in the forms language;
that is a later change to the forms builder.

## A main contractor that arrives later

The copy is given at the moment of submission. A consultant or client-side company that joins later
is given the submitted forms (M18-3a); a main contractor is not given a consultant's earlier
inspections, because it did not do the work they looked at. This also holds for the only main
contractor back from a suspension: it reads what is submitted from then on.

## Not included

- A finding does not create a snag or a non-conformance report. The consultant raises those where
  they belong.
- No schedule or reminder for the weekly round (forms builder, R2).
- No notification on submission.
