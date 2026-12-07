# 0006. UAE regulatory rules as effective-dated rule packs

- **Status:** Accepted
- **Date:** 2026-12-07
- **Deciders:** leader session

## Context

The blueprint (L-014) depends on regulations that differ by emirate and free
zone and that change over time. Examples: overtime multipliers and
end-of-service gratuity (Federal Decree-Law No. 33 of 2021), the summer
midday outdoor-work ban window, the VAT rate and time-of-supply rules,
corporate-tax thresholds, authority and permit stage lists, public holidays,
and retention or LD defaults. Hard-coding them would mean silent errors when
the law changes and a code release for every regulatory update.

## Decision

- Regulatory and jurisdictional parameters live in **rule packs**: versioned, effective-dated data per jurisdiction (Federal, each emirate, and free zones such as DDA or Trakhees where they differ).
- Each rule entry has: key, jurisdiction, value or structured parameters, `effective_from` and optional `effective_to`, an **official source URL**, the date it was verified, and who verified it.
- Code asks a `rules` module for values, for example `rules.get('labour.overtime.night_multiplier', { jurisdiction, at })`. Business modules never embed regulatory constants.
- A regulatory change is a reviewed data change (a rule-pack migration) with a source citation, never a silent edit. Computations that depend on rules record the rule-pack version they used, so historical documents (for example, a 2026 IPC) can be reproduced.
- Calculations such as gratuity, overtime and VAT have golden-vector tests per rule-pack version.
- Tenants can override **contractual defaults** (retention %, LD cap, payment terms) per project. They cannot override **statutory rules**.

## Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| Constants in code | Simple | Law changes need code releases, with no history or citation | Error-prone and unauditable |
| Free-form tenant settings | Flexible | Every tenant re-enters the law and gets it wrong | Statutory rules must be curated centrally |

## Consequences

- **Positive:** correct historical calculations, auditable sources, and fast regulatory updates. Supporting a new emirate becomes data entry.
- **Negative:** the `rules` module must exist early (Phase 3), and someone must own verifying rule sources.
- **Follow-ups:** module specs list their regulatory rules with sources (`modules/TEMPLATE.md` §7). Phase 3 builds the rules module and seeds the Federal and Dubai packs.
- **Revisit when:** rule complexity outgrows key/value parameters. Then consider a decision-table engine.
