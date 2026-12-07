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

## Amendment 1 (2026-12-07)

Decided by the leader while reviewing the `@pm/rules` library (PR #44). The ADR status stays Accepted.

- **Binding precedence.** Resolution is most specific jurisdiction first (free zone, then emirate, then federal). A rule entry may set `precedence: "binding"`: no more specific jurisdiction may define the same key on overlapping dates, and a pack set that does is rejected at load (`RULE_PRECEDENCE_CONFLICT`). This is **not** the same as `statutory`. `statutory` says a **tenant** cannot override the entry; `binding` says a **more specific jurisdiction** cannot. An entry can be one, both or neither. Use `binding` only where the legal instrument itself binds lower jurisdictions. Federal labour rules are **not** binding: DIFC and ADGM have their own employment laws, so a free-zone pack can override them within its zone.
- **Jurisdiction object form.** A jurisdiction is `{ level: "federal" }`, `{ level: "emirate", emirate }` or `{ level: "free_zone", emirate, code }`, with a canonical id: `federal`, `emirate:dubai`, `free_zone:dubai:dda`. A free zone names its emirate, which gives the resolution chain. Mapping from spec 01's flat ids:

  | Spec 01 id | Canonical id |
  | --- | --- |
  | `federal` | `federal` |
  | `abu_dhabi`, `dubai`, `sharjah`, `ajman`, `umm_al_quwain`, `ras_al_khaimah`, `fujairah` | `emirate:<id>` |
  | `dda` | `free_zone:dubai:dda` |
  | `trakhees` | `free_zone:dubai:trakhees` |

  Other free zones follow the same pattern, with the emirate they sit in.
- **Production guard at resolve time.** A pack with any unverified source may be loaded (so a draft can be reviewed) but cannot be read in a production context: `RULE_PACK_UNVERIFIED`.
- **Pins.** A computation stores `{ pack_id, version, content_hash }`. Resolving with a pin is exact and ignores precedence.
- **Hashing and text.** The hash is SHA-256 over the canonical JSON, behind a single replaceable function. Pack text must be Unicode NFC.
- **Dates.** Rules apply to UAE calendar days. Callers convert instants with `toUaeCalendarDate` (Asia/Dubai).

### Required spec changes

| Spec | Section | Change |
| --- | --- | --- |
| 01 platform core | §6.9 | Move the rules interface from flat jurisdiction ids to the object form and canonical ids above. Add `precedence` to the entry shape, and `pack` (`pack_id`, `version`, `content_hash`) to the result in place of `packVersion`. |
