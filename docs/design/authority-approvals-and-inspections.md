# Design: Authority approvals, authority inspections and the handover gate (R1)

- **Status:** Draft for leader review
- **Implements:** ledger L-045 (mandatory, referenced government approvals; authority inspections with dates and uploaded reports visible to everyone), extends spec 02 §5.1 and §6.1 (permits and NOCs), spec 03 §7 (UAE statutory clocks) and spec 04 R-45, R-51 (taking-over request, comment actions)
- **Reads with:** `docs/design/04-quality.md` (on `main`, follow-up in PR #82), `docs/design/02-document-control.md` (PR #69), `docs/design/blocker-register.md`, `docs/design/variations-and-deviations.md` (PR #83), `docs/api/conventions.md`, ADR-0005 with Amendments 2 and 4 (PR #62), ADR-0006 and Amendment 1 (rule packs), ADR-0007, ADR-0013, ADR-0014 (PR #43), ADR-0015 (PR #59), ADR-0017 (PR #60)
- **Binding inputs:** L-038 to L-049 (`docs/LEDGER.md`), the research `docs/product/research/uae-approvals-and-inspections.md` (cited below as "research"), points 4 to 6 of `docs/product/research/uae-g10-project-organisation.md` (cited as "G10 research"), `docs/product/research/uae-project-lifecycle.md` (cited as "lifecycle")
- **Leader rulings applied:** R1 to R9 as given in the brief (camelCase JSON and snake_case columns, `row_version` in `If-Match`, 409 only for `STALE_VERSION`, `STEP_NOT_OPEN` and `IDEMPOTENCY_IN_PROGRESS`, 404 and `REFERENCE_INVALID`, project routes, one idempotency store, no money outside CON, shared pieces only, one class per table)

**Two kinds of host.** This design uses "host" in two senses and keeps them apart. The **host** (also written **tenant host**) is the organisation that hosts the tenant and the project, the consultant (including a PMC) or the project owner (L-043). It sets project attributes, assigns the obtainer of a requirement, requests waivers and receives gate and clock notifications. The **visit host** is the party that receives one authority inspection visit on site, the main contractor (also for a subcontractor's package, L-061) and the user acting for it. It requests and schedules the visit, records the result, raises and closes comment actions. The `host_org_id` and `host_user_id` columns and the `hostOrgId` event field of `authority_inspections` name the visit host. Where this text says only "host", it means the tenant host.

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this document has a subcontractor or supplier, or one of their roles or personas, sign in, act, read or be notified, the main contractor does it instead and names that organisation on the record. Nothing is sent to it. This paragraph prevails over the text below.

This is a technical design, not a spec. It decides how the owner's approvals-and-inspections instruction (L-045) is built in R1. It changes no spec, ADR or catalogue. Everything it needs from them is listed in section 13 as a request. No permission string or event is used as if it existed: where a string is not in spec 01 §3.3 today it is written as a request in section 13.4.

## 0. Decisions in one page

| # | Decision | Why |
| --- | --- | --- |
| AA-1 | One module `authority` in `apps/api/src/modules/authority/`, with sub-modules `requirements`, `gates`, `inspections`, `soil`, `clocks`, `certified-items` and `periodic-reports`. One public entry point (`index.ts`). It owns the **requirement register** (`authority_requirements`, `authority_documents`), which design 02 (PR #69) sketches in its §2.13.4. Design 02 keeps the permit lifecycle (spec 02 §5.1). Section 13.1 lists what #69 hands over. If the leader prefers to leave the register in #69, the alternative is in question T-1 | One owner for "what the emirate requires, who obtains it and whether the gate is open". Splitting the register from the inspections and the gates would put one rule across two modules |
| AA-2 | Every requirement names who **obtains** it. The rule pack gives a default party type and the allowed alternatives. The project resolves that to an organisation (`obtained_by_org_id`) when the list is generated. **Obtained by** is the accountable party shown on the board. **May upload** is wider: the obtainer, the host and the main contractor may upload for any stage (L-040 makes the main contractor responsible for the authority documents, because authorities never use the app). An unrelated party gets `422 UPLOADER_NOT_RESPONSIBLE_PARTY` (the code design 02 already names) | Research section 7 and finding 3: the consultant obtains design-stage approvals, the contractor obtains shoring, piling, structural inspections and completion items |
| AA-3 | "Mandatory" is **rule-pack data**: an entry of the key family `authority.requirement.*` per jurisdiction (emirate or free zone) says which item is `required`, `conditional` or `informational`, for which project type, at which stage and for which gate. It is effective-dated, sourced and verified under ADR-0006. Tenants add private requirements of their own, never a statutory one | ADR-0006: regulatory parameters are never constants in code |
| AA-4 | Four **stage gates**, a closed list in code: `permit_application`, `site_start`, `completion_request`, `handover`. The rule pack decides which requirement belongs to which gate. A gate with a requirement that is missing, expired or has open comment actions refuses the command it guards with `422 MANDATORY_APPROVAL_MISSING` | The owner's "mandatory fields" must stop the next step, not only turn a dashboard tile red |
| AA-5 | A requirement has a **stored decision** (`open`, `not_applicable`, `waived`, `withdrawn`, plus an acceptance flag) and a **computed state** (`missing`, `met`, `expired`, `open_actions`, and so on) derived from its evidence (a document, a permit, an inspection or a soil record). The state is never stored on the requirement. A sibling table `stage_gate_status` holds the last computed gate result so that a change is detected and published once | R9: derived rows live in a sibling table. No second source of truth |
| AA-6 | A requirement can be **waived** only through an ADR-0014 instance (`02.authority_waiver`), with a reason and a developer-side approver. A waiver is shown, never hidden. The gate counts it as met, and the owner's dashboard lists it | L-040: tracked "until it is uploaded or waived with a reason" |
| AA-7 | An **authority inspection visit** is its own record (`authority_inspections`), not an external-record row of quality. It carries the request, the scheduled date, the visit host, attendees, the result, the uploaded report, comments turned into actions (the R-51 pattern), a re-inspection chain and penalty child records. Class **WSH**: every project member sees it, owner included (L-045). Section 13.2 lists what PR #82 removes from the quality design | One entity, one owner, one visibility rule |
| AA-8 | **Money.** A late-request, inspection or repeat-inspection fee lives in `authority_charges`, class **PRV**, owned by the paying organisation and read only with `noc:view_fee`. A **fine** is an authority's decision and not contract money: its amount lives in `authority_penalty_amounts`, class **GRT**, granted to the client side, the main contractor and a penalised organisation that has a login. The consultant has no grant (L-061, RULINGS §14, section 2.6.4). The WSH penalty row says that a penalty exists, its cause, the party responsible and what it did, and holds no amount | Fees follow `permit_fees` in design 02 |
| AA-9 | A **casting window** (a structural no-objection that is valid for a stated period) is data: a row created when the result is recorded, with its end computed from the `authority.clock.casting_window` rule and the rule-pack pin stored. An expired window is **never** a reason to refuse recording a pour that has happened. It sets a flag, notifies and raises a constraint. A per-project setting can make a *new pour request* refuse (`CASTING_WINDOW_NOT_OPEN`), default off | A system must record facts. A refusal after the concrete is in the formwork falsifies the record |
| AA-10 | **Statutory clocks** are rule-pack entries (`authority.clock.*`) and runtime rows (`statutory_clocks`). All date arithmetic goes through P-12 (`Calendar`, `Rules`). A lapsed clock alerts and flags. It never cancels a permit: only the authority does | The platform tracks authority processes; it does not define the law (spec 02 §7) |
| AA-11 | The **handover gate** is a port, `HandoverGate`, provided by this module. The taking-over request use case (spec 04 R-45, R4 release) calls it next to its own hold-point and snag checks. Section 5.2 is the contract and section 13.2 the exact change in PR #82 | The leader asked for a port that quality calls, so that quality does not read approvals tables |
| AA-12 | The **soil investigation** is a record (`soil_investigations`) that carries the accredited laboratory, the licensed geotechnical engineer, the consultant's witnessing and the report. It satisfies the soil requirement of the gate and is an input to the design and piling approvals | Research finding 3 and 7 (Dubai Administrative Resolution 37 of 2021, Art. 57) |
| AA-13 | **Recurring third-party certificates** (cranes, hoists, scaffolds, pressure vessels) keep their intervals in the rule pack and register their expiry with the watchtower of the staff-documents design (branch `claude/p4-design-staff-documents`, not yet pushed). This design adds only a small item register and does not build a second watchtower | Reference, do not duplicate |
| AA-14 | The two **Dubai Municipality circulars** become data and one table: the 11-3-1 site reviewing file is a checklist profile over existing records (no new evidence table), and the 11-6-1 consultant inspection report is a filing record (`periodic_inspection_reports`) with a 14-day cadence clock. The report's content is a report profile (`dxb.dm.periodic_inspection`, spec 03 §7.5, `template_pending`) | The form fields are not published, so the platform records the filing fact and does not invent a form |
| AA-15 | Errors follow R3 and R4. A gate, a missing mandatory item and every other business rule is `422` with its own code. A path id that is missing or hidden is `404 NOT_FOUND`, a body id is `422 REFERENCE_INVALID`, an authorisation failure is `403 FORBIDDEN`. Separation of duties is `403 FORBIDDEN` | Conventions section 6.2 |
| AA-16 | No local copy of a shared piece (R8): numbers from `NumberingService.allocateNumber`, blockers through the `Blockers` port, decisions through the ADR-0014 engine, notifications through the ADR-0015 planner, files and exports through ADR-0007 and ADR-0017 jobs | Leader ruling R8 |

## 1. Scope

### 1.1 In scope for R1

| Capability | Source | Section |
| --- | --- | --- |
| Per-emirate and per-free-zone list of required approvals, NOCs, permits, certificates and inspections, generated for each project from the rule pack, each with its authority, stage, gate, obtained-by party, reference number and expiry | L-045, research sections 2 to 5 and 8 (findings 2 to 4) | 2.3, 2.4, 3 |
| Mandatory documents attached and referenced: reference number, issue date, expiry, file | L-045, spec 02 R-1 to R-7 | 2.4 |
| Four stage gates that block the next command while a mandatory item is missing, expired or has open comments | L-045, research finding 4 | 2.5, 5.1 |
| Authority inspection visits with a scheduled date, visit host, attendees, result, uploaded report, comment actions, re-inspection and penalties | L-045, research section 6 | 2.6, 3.2 |
| Casting window as data, with alerts and a constraint | Research finding 4 (DDA structural inspection) | 2.6.5 |
| Handover gate port: building completion certificate, civil defence certificate and utility connections recorded | L-040, L-045, spec 04 R-45, research finding 5 | 5.2 |
| Soil investigation record | L-045, research finding 3 and 7 | 2.7 |
| Recurring third-party certificates feeding the watchtower | Research finding 12 (DM Safety Guide 2-15) | 2.8 |
| Statutory clocks as data | Research finding 8 | 2.9 |
| DM circular 11-3-1 checklist and 11-6-1 report profile | G10 research points 4 and 6 | 2.10 |
| Notification and My Work for every comment action, clock and expiry | L-041, ADR-0015 | 9.3 |
| A demo seed for a Dubai G+10 with a full approval trail and two authority inspections, one failed with comments | L-041, L-045 | 11 |

### 1.2 Deferred or owned elsewhere

| Item | Where it goes |
| --- | --- |
| The permit application lifecycle (cycles, fee receipts, owner sign-off, expiry alerts, renewal) | Design 02 (PR #69), spec 02 §5.1. This design reads permit status and never writes a permit |
| Hold points, WIRs, NCRs, snags, the taking-over request itself | Quality design (`docs/design/04-quality.md`, PR #82). The request is R4 and calls the port of section 5.2 |
| Variations, deviations and extension-of-time records | PR #83. This design offers one port so that a deviation that changes an authority-approved drawing opens a re-approval task (section 5.4) |
| Staff, company and operator documents and the expiry watchtower | Staff-documents design (branch `claude/p4-design-staff-documents`). Section 2.8 states the minimum this design assumes of it |
| The progress report profile `dxb.dm.periodic_inspection` | PR #75 (spec 03 §7.5). This design supplies the filing record and the cadence clock |
| Applying the Dubai Executive Council penalty schedule | The schedule is not found (research section 6.1). A penalty amount is entered by a person from the notice |
| Back-charging a penalty to a subcontractor | Spec 05, R2 (G-24). The back-charge is a CON row |
| Plot, master-developer and sales-side approvals before the project exists | Out of the project's scope (L-042, L-049). Only the ones the research ties to the permit are listed, as informational rows |
| Occupancy certificates, tenancy approvals, anything after the taking-over certificate | Out of scope (L-042, L-049). Abu Dhabi occupancy certificate to the landlord (AUH-13) is not seeded |
| Authority logins of any kind | Never (L-040) |
| The unit QR and every occupant item | Withdrawn (L-042) |

### 1.3 Non-goals

- The platform does not submit anything to an authority portal. It records what the contractor or consultant did there (L-040).
- It does not interpret a violation or compute a penalty from a law. It records the notice.
- It does not hold the text of a code or a bylaw. The rule pack holds parameters and the source link.

## 2. Data model

### 2.1 Conventions

Design 04 (quality) section 2.1 applies word for word: `tenant_id` on every table, composite foreign keys `(tenant_id, project_id, parent_id)`, the common envelope of spec 01 §4.1 (`id`, `ref`, `created_at`, `created_by`, `updated_at`, `updated_by`, `row_version`, `deleted_at`, `owner_org_id`), `row_version` as the only concurrency counter (R2), `snake_case` columns and `camelCase` JSON (R1), enumerations as `text` with `CHECK`, `date` for Asia/Dubai calendar days, `timestamptz` for instants, soft delete only for a record that never entered its workflow, and audit events that hold identifiers and hashes only. This design adds:

- **The pin.** Every row computed from the rule pack stores `pack_id`, `pack_version` and `pack_content_hash` (ADR-0006 Amendment 1, section "Pins"). The tables that carry it are `authority_requirements`, `casting_windows`, `statutory_clocks` and `soil_investigations`. Re-reading the row later uses the pin, so a rule change never moves an issued date.
- **The no-price rule.** Free text on a WSH row must not carry a price. The shared check of the blocker design section 2.4 runs on every free-text field below. It is the reason `amount_recorded` is a flag and not a figure.
- **References.** `ref` values come from `NumberingService.allocateNumber` (R8). Series registered by this module: `ARQ-<project>-<seq>` (requirement), `AIN-<project>-<seq>` (authority inspection), `APN-<project>-<seq>` (penalty), `SOI-<project>-<seq>` (soil investigation), `SCI-<project>-<seq>` (certified item), `PIR-<project>-<seq>` (periodic inspection report). The quality series `XIR` stays for laboratory and third-party records only (section 13.2).
- **Authority keys.** `authority_key` is the catalogue key of design 02 (`dxb.dm`, `dxb.dda`, `dxb.dcd`, `dxb.dewa`, `dxb.rta`, `auh.dmt`, `shj.sm` and so on). Statutory authorities come from the rule pack and are never copied (design 02 section 2.10). Authorities are record-only participants (L-040): no table here has an authority user.
- **Party-type names** are those of the G10 research and PARTIES.md (PR #62): `developer`, `pmc`, `cost_consultant`, `lead_consultant`, `supervision_consultant`, `design_subconsultant`, `main_contractor`, `enabling_contractor`, `domestic_subcontractor`, `nominated_subcontractor`.

### 2.2 Table classes

Classes are those of ADR-0005 Amendments 2 and 4. Every table is in the registry that the schema code and the fitness test read. No table here is CON and none has an OR in a policy (R9).

| Table | Class | Notes |
| --- | --- | --- |
| `authority_tenant_requirements` | TEN | Host-defined private requirements (a master developer's NOC, a client rule). Same value shape as a rule entry. Never statutory |
| `authority_requirements`, `authority_documents`, `authority_revision_requests`, `stage_gate_status` | WSH | The register and its derived gate result. No amount, no CON id |
| `authority_inspections`, `authority_inspection_attendees`, `authority_inspection_actions`, `authority_inspection_comments`, `authority_penalties`, `authority_approved_set_items` | WSH | Visible to every project member (L-045). A penalty row has `amount_recorded` and no amount |
| `casting_windows`, `casting_window_alerts_sent` | WSH | Time only |
| `soil_investigations`, `soil_investigation_links` | WSH | The report is a project document |
| `statutory_clocks`, `statutory_clock_alerts_sent` | WSH | Time only |
| `site_certified_items`, `site_item_certificates`, `periodic_inspection_reports` | WSH | |
| `authority_charges` | PRV | `owner_org_id` is the paying organisation. Restrictive party policy on `app.party_org_id`. Every unique index starts with `tenant_id` and `owner_org_id` (Amendment 2 section 7). Read needs `noc:view_fee` |
| `authority_penalty_amounts` | GRT | The fine amount only. Grant rows for the client side, the main contractor and a penalised organisation with a login. A record-only party has no grant and no user |

Derived rows are siblings, never extra columns on a different class (R9): `stage_gate_status` derives from the requirement rows, `casting_window_alerts_sent` and `statutory_clock_alerts_sent` derive from their parents, and the money of a fine is not a column of `authority_penalties` but a GRT row in `authority_penalty_amounts`. **No WSH table in this module has a `*_minor` or `currency` column.** The money-column fitness rule of Amendment 4 section 4b covers this module, except `authority_charges` (PRV) and `authority_penalty_amounts` (GRT), which, like `permit_fees` in design 02, each need an allow-list entry with a reason.

### 2.3 Rule-pack data (ADR-0006)

The module reads five key families. Business code never embeds an emirate, an authority, a number of days or a threshold. Resolution is most specific jurisdiction first (free zone, then emirate, then federal), so a DDA pack replaces the Dubai Municipality route for DDA zones without a code branch. `precedence` stays `most_specific_wins` and `kind` is `statutory` for a legal requirement and `contractual_default` for a custom that is not law.

| Key family | One entry is | Read by |
| --- | --- | --- |
| `authority.requirement.<slug>` | A required item: approval, NOC, permit, certificate, inspection or record | The generator (section 2.4), the gates (2.5) |
| `authority.inspection_type.<slug>` | A kind of authority visit and what its result does | Inspections (2.6) |
| `authority.clock.<slug>` | A statutory period | Clocks (2.9), casting windows (2.6.5) |
| `authority.soil_investigation` | What the emirate demands of a soil investigation. One entry per jurisdiction | Soil (2.7) |
| `authority.recurring_certificate.<category>` | The inspection interval of a category of equipment | Certified items (2.8) |
| `authority.checklist.<slug>` | A checklist profile such as the DM site reviewing file | Section 2.10 |

An entry is a rule entry of the `@pm/rules` library with `value.type = "parameters"`. The shape of a requirement entry, as an example (the values are an illustration, not a seed row):

```json
{
  "key": "authority.requirement.final_design_approval",
  "kind": "statutory",
  "value": {
    "type": "parameters",
    "value": {
      "schema": 1,
      "title": { "en": "Final design approval", "ar": null },
      "kind": "approval",
      "evidenceKind": "document",
      "authorityKey": "dxb.dda",
      "serviceKey": "dxb.dda.final_design_approval",
      "stage": "DS",
      "gate": "permit_application",
      "status": "required",
      "appliesWhen": [{ "attr": "buildingClass", "in": ["non_villa", "villa"] }],
      "obtainedBy": {
        "default": "lead_consultant",
        "allowed": ["lead_consultant", "supervision_consultant", "main_contractor"]
      },
      "referenceRequired": true,
      "validityMonths": 12,
      "needsAcceptance": false,
      "dependsOn": ["preliminary_design_approval"],
      "submitGuard": null,
      "question": null,
      "note": "Source row DXB-08 of the research"
    }
  },
  "source": "dda-final-design-approval",
  "effective_from": "2026-01-01"
}
```

| Field | Rule |
| --- | --- |
| `title` | `en` required. `ar` stays `null` until a person reviews the wording. Nothing is machine translated |
| `kind` | `approval`, `noc`, `permit`, `certificate`, `inspection`, `record` |
| `evidenceKind` | `document` (an upload with a reference number), `permit` (a permit record of design 02 in an active state), `inspection` (a visit of 2.6), `soil_investigation` (a record of 2.7) |
| `stage` | `PD`, `DS`, `BC`, `CN`, `TC`, `CP` (research stage codes). They map to lifecycle S1 and S2 (PD, DS), S4 and S5 (BC), S6 (CN), S7 (TC), S8 and S9 (CP) |
| `gate` | The gate that needs this item met, or `null` for an item that is tracked but gates nothing |
| `status` | `required` (a statutory mandatory item), `conditional` (applies after a yes or no from the host, see below), `informational` (tracked and shown, never gating) |
| `appliesWhen` | A list of predicates over project attributes, all of which must hold. Operators `eq`, `in`, `gte`, `lte`. The attributes are in section 13.4. A predicate whose attribute is empty on the project turns the item into `conditional` and asks; it never drops the item silently |
| `obtainedBy` | `default` party type and the `allowed` alternatives (section 2.4). Never an authority: authorities do not act |
| `referenceRequired`, `validityMonths` | Spec 02 R-5 and R-6. `validityMonths` is set only where a source gives it |
| `needsAcceptance` | The consultant (or PMC) must accept the uploaded document before the item counts as met |
| `dependsOn` | Requirement slugs that must be met before this one can be uploaded (the order of research section 1 point 1) |
| `submitGuard` | For `evidenceKind: "permit"` only: the gate whose command is the submission of this permit (section 2.5) |
| `question` | The yes or no question put to the host for a `conditional` item, in the text of the rule |

**Verification and the production guard.** ADR-0006 Amendment 1 lets a pack with any unverified source load but refuses to read it in production (`RULE_PACK_UNVERIFIED`). The verification flag is per pack, not per entry. So the data is split into two packs per jurisdiction: a **verified** pack holds only entries whose labels in Appendix A are VERIFIED, and a **candidate** pack holds the PARTIAL and the UNVERIFIED entries. In production only the verified pack resolves, so a PARTIAL or UNVERIFIED row never becomes a mandatory gate by accident. The demo profile resolves in `non_production` context and shows the candidate rows with an "unverified" badge. Verifying a row is a reviewed data change that moves it from one pack to the other, with its source and date (ADR-0006).

**Coverage banner.** A project whose jurisdiction has no verified pack, or only some of its rows verified, still works: the register holds the entries that exist, including the tenant's own. The gate evaluates what it has and reports `coverage` as `verified`, `partial` or `none`. The web client shows a banner when it is not `verified`: "The statutory list for this jurisdiction is not fully verified. Add the items your authority requires." Failing closed on an empty list would block every project in an emirate whose rows are not yet verified (decision, question T-2).

### 2.4 Requirements and documents: who obtains what

#### `authority_requirements` (class WSH)

One row per requirement of a project. The generator (below) writes it. A person changes only the columns marked "person".

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `ref`, `seq` | | `ARQ-<project>-<seq>` |
| `requirement_key` | text NOT NULL | The rule slug, or `tenant.<slug>` for a private one. `UNIQUE (tenant_id, project_id, requirement_key)` |
| `origin` | text NOT NULL | `rule_pack` or `tenant` |
| `title_en`, `title_ar` | text | Copied from the entry, so a later rule change does not rename an issued record |
| `authority_key`, `service_key` | text | `service_key` may be null |
| `kind`, `evidence_kind`, `stage`, `gate_key`, `rule_status` | text | As the entry. `gate_key` null means tracked only |
| `reference_required`, `needs_acceptance` | boolean | |
| `validity_months` | integer NULL | From the entry |
| `depends_on_keys` | text[] | |
| `applicability` | text NOT NULL | `applies`, `not_applicable` or `unanswered`. A `required` entry starts `applies`. A `conditional` entry whose predicates hold starts `applies`, whose predicates fail starts `not_applicable` and whose attributes are empty starts `unanswered`. In schema version 2, a `conditional` entry that also has a `question` stays `unanswered` when its predicates hold, and a building use that may contain the one a predicate asks for (mixed, other) is a question, never `not_applicable`. Person: the host or the obtaining party answers a `conditional` item, with a reason when the answer is `not_applicable` |
| `applicability_reason`, `applicability_by` | text, uuid | |
| `obtained_by_party_type` | text NOT NULL | The default of the entry |
| `obtained_by_org_id` | uuid NULL | The organisation that obtains it (section "Who obtains"). Null means unassigned. Person: the host reassigns within `allowed` |
| `obtained_by_reason` | text NULL | Required when the host changes the default |
| `decision` | text NOT NULL DEFAULT `open` | `open`, `waived`, `withdrawn`. `withdrawn` is set only by the generator when a later rule version removes the entry and no evidence exists |
| `waived_at`, `waived_by`, `waiver_reason`, `waiver_instance_id` | | The waiver comes from an engine instance (AA-6). `waiver_instance_id` is a plain id, never a foreign key into engine tables |
| `accepted_at`, `accepted_by` | | When `needs_acceptance` |
| `permit_id` | uuid NULL | A permit record of design 02 (plain id, validated through the `Permits` port). Set when the PRO starts a permit from the requirement. Evidence of kind `permit` |
| `rule_withdrawn_on` | date NULL | Set when a later pack removes the entry but evidence exists. The row stays and is flagged |
| pin columns | | Section 2.1 |

**Who obtains.** Each entry names a default party type and a list of allowed alternatives. The generator resolves the default to an organisation through `ParticipantDirectory.orgsByPartyType(projectId, partyType)`:

| Situation | Result |
| --- | --- |
| Exactly one participant of that party type | `obtained_by_org_id` is that organisation |
| None | `obtained_by_org_id` is null, the item shows "unassigned", and the gate counts it in `unassignedCount` until the host assigns an organisation |
| More than one (two consultants, two contractors) | Null with the same flag. The host picks. The design never guesses between two consultants |

The defaults come from the research, section 7 and finding 3:

| Stage | Default obtainer | Examples |
| --- | --- | --- |
| Pre-design and design (PD, DS) | `lead_consultant` (a PMC may be assigned instead) | Preliminary and final design approval, civil defence design approval, utility, telecom, roads and sewerage NOCs, the witnessing of the soil investigation |
| PD items about the plot and the appointment | `developer` | Plot documents, the appointment letter, the master developer NOC |
| Before construction (BC) | `main_contractor` | Shoring, piling, sub-structure and temporary construction permits, dewatering, night work, fence and road NOCs, contractor licence and insurance. The safety plan is submitted by the contractor and approved by the consultant |
| Building permit | `lead_consultant` or `main_contractor` | Dubai: "construction consultants and contractors" may apply (DXB-16). The other emirates are UNVERIFIED. The entry lists both and the host chooses |
| Construction (CN) | `main_contractor` | Structural, piling and shoring inspection requests, third-party equipment certificates, accident notices |
| Testing and commissioning, completion (TC, CP) | `main_contractor` | Civil defence installation and conformity certificates, the building completion certificate, the final survey, the utility connections |
| Consultant-side completion items | `lead_consultant` | The consultant's compliance certificate (DDA) and completion check (Sharjah) |
| The owner's own items at completion | `developer` | The owner's NOC for the completion certificate (DDA) |
| A package of a subcontractor | The subcontractor's party type | A fire-fighting installation certificate. The main contractor may still upload it as the proxy (L-040) |

**Reassigning.** `PATCH /authority-requirements/{requirementId}` with `If-Match` changes `obtainedByOrgId` only to an organisation whose party type is in `allowed`. Otherwise `422 OBTAINED_BY_NOT_ALLOWED`. The reason is required (a validation error if empty) and the change is audited.

**The generator.** A job and a command (`POST /authority-requirements:refresh`) run it. It runs when the project's jurisdiction and attributes are first set, when an attribute that appears in a predicate changes, on E-06 `rule_pack.published` for the key family, and when a participant of a default party type joins or leaves (E-07). It is idempotent and additive: an entry already present keeps its row and its evidence, a new entry adds a row, and an entry removed by a later pack marks `withdrawn` (no evidence) or sets `rule_withdrawn_on` (evidence exists). It never deletes. Tenant entries (`authority_tenant_requirements`) are merged after the pack entries and may add rows and add `gate` and `status: required` to their own rows. A tenant entry cannot change or remove a `statutory` one.

#### `authority_documents` (class WSH)

The upload that satisfies a requirement whose `evidence_kind` is `document`. Utility connections are documents too: a permanent electricity, water or sewerage connection is recorded as a document with the connection reference (the account or connection number), the date and the file.

| Column | Type | Notes |
| --- | --- | --- |
| `requirement_id` | uuid NOT NULL | Composite foreign key |
| `authority_key` | text NOT NULL | |
| `reference_no` | text NOT NULL | The authority's own reference, free text (research section 1: no public format). An optional pattern `authority.reference_pattern.<service>` can warn, never refuse |
| `issue_date` | date NOT NULL | Not in the future, not before the application it answers (spec 02 R-4) |
| `expiry_date` | date NULL | Required when the requirement has `validity_months`, unless `no_expiry_reason` is set (spec 02 R-5) |
| `no_expiry_reason` | text NULL | |
| `uploaded_by_org_id` | uuid NOT NULL | Equals `owner_org_id` |
| `uploaded_by_user_id` | uuid NOT NULL | |
| `document_version_id` | uuid NOT NULL | The file lives in the documents module (design 02 R-40, ADR-0007). Attachment role `authority_certificate` |
| `status` | text NOT NULL | `current` or `superseded`. A newer upload for the same requirement supersedes the older one, which stays |
| `supersedes_document_id` | uuid NULL | Composite self-foreign key |

A reference is unique among the documents in force on the project, per authority: no item takes a reference another item's newest or in-force document carries (`422 DUPLICATE_AUTHORITY_REFERENCE`). The same item may file a reference it already carries, as a correction: a new row that names the one it corrects (`supersedes_document_id`) and why (`correction_reason`). A document is never edited or deleted.

**Which document counts.** A document in force stays in force until a newer one has passed the virus scan and, where the rule asks, been accepted. So an unchecked or infected file never reopens a gate; an infected one reads `fileState: refused` and counts as not filed. Whoever accepts is never whoever filed it (also held by the database).

**The upload rule.** **Obtained by** (`obtained_by_org_id`) is the accountable party and is what the board shows. **May upload** is a wider set: the obtaining organisation, the host, and the main contractor for **any** stage (L-040: the main contractor is responsible for uploading authority documents, so a consultant-obtained design approval is also uploaded by the main contractor when the consultant hands it over). Every upload needs `noc:create`, and no role is refused for also holding `noc:accept`. A main contractor replaces only a document of an item its own company is to obtain. Any other uploader, such as an unrelated subcontractor or a party with no link to the requirement, is `422 UPLOADER_NOT_RESPONSIBLE_PARTY`. A requirement with no obtainer (unassigned) accepts an upload from the host or the main contractor. The row records `uploaded_by_org_id` separately from the obtainer, so the board still shows who is accountable. The main contractor attaches a subcontractor's certificate and names the subcontractor (L-061).

#### `authority_revision_requests` (class WSH)

Opened through the port of section 5.4 when a change invalidates an approval that was obtained (a deviation that departs from an authority-approved drawing, PR #83, rule R-DEV-3).

| Column | Type | Notes |
| --- | --- | --- |
| `requirement_id` | uuid NOT NULL | The approval that must be revisited |
| `source_kind`, `source_id` | text, uuid | `deviation`, `design_change` or `authority_comment`, and the source record (plain id). `UNIQUE (tenant_id, project_id, source_kind, source_id, requirement_id)` makes the port idempotent |
| `status` | text NOT NULL | `open`, `done`, `cancelled` |
| `due_on` | date NULL | |
| `done_at`, `done_by`, `new_document_id` | | `done` needs a new document version on the requirement, or a reason |

An open revision request makes the requirement's computed state `reapproval_needed`, which is not met, so the gate closes again. It becomes a work item for the obtaining organisation (E-03).

#### `authority_approved_set_items` (class WSH): the approved drawing set

L-045: the consultant reviews a contractor's drawing against the drawings the authority stamped at the start of the project. A requirement of kind `approval` or `permit` therefore carries the **approved set** it governs.

| Column | Type | Notes |
| --- | --- | --- |
| `requirement_id` | uuid NOT NULL | Composite foreign key |
| `document_version_id` | uuid NOT NULL | The stamped drawing or specification file (documents module) |
| `drawing_id` | uuid NULL | The register row of design 02, when the file is a registered drawing |
| `discipline_id` | uuid NOT NULL | Reference-list discipline (spec 01 §4.2). The same uuid that PR #69 stores on `drawings.discipline_id`, so its review screen passes the `disciplineId` the port takes |
| `authority_reference` | text NOT NULL | The authority's reference on the stamp |
| `stamp_date` | date NOT NULL | |
| `status` | text NOT NULL | `current` or `superseded` (a re-approval supersedes, never edits) |
| `supersedes_item_id` | uuid NULL | Composite self-foreign key |

Items are added with the document upload (`authorityApprovedSet[]` in the upload body) or later by the uploader. The set is read through the port of section 5.3, `AuthorityApprovedSet.forDiscipline`. The re-approval trigger of section 5.4 compares a deviation or design change against these items.

### 2.5 Stage gates

The four gates are a closed list in code. Which requirement belongs to which gate is rule-pack data (`gate` in the entry).

| Gate | Meaning | Guards (the command that calls `assertOpen`) | Typical members |
| --- | --- | --- | --- |
| `permit_application` | The design-stage approvals are in. The building permit can be applied for | The `:submit` command of a permit whose requirement entry has `submitGuard: "permit_application"` (design 02, section 5.2). In Dubai that is the building permit | Preliminary and final design approval, the soil report, civil defence design approval, the utility, telecom, roads and sewerage NOCs, the appointment letter |
| `site_start` | The permit and the pre-start items are in. The site can start | The stage command that moves the project to `construction` (request to spec 01, section 13.4). It also drives the R-11 work-start hold flag as a warning on the daily report | The building permit, shoring, piling and sub-structure permits, contractor licence and insurance, the approved safety plan, dewatering, fence and road NOCs, the adjacent-building survey |
| `completion_request` | The works are inspected and certified. The contractor can apply for the building completion certificate | The `:submit` command of a permit whose entry has `submitGuard: "completion_request"` (the building completion certificate service) | Structural, piling and civil defence installation inspections passed with no open comment, third-party equipment and product conformity certificates, the consultant's compliance certificate, the third-party building survey where required |
| `handover` | The authorities have issued their completion outputs. The taking-over certificate can be requested | `HandoverGate.assertReady` in the taking-over request use case (section 5.2) | The building completion certificate, the civil defence completion certificate, the final survey, the utility connections, the telecom operator's acceptance certificate (the completion certificate needs it), for homes the connected smoke detectors (Hassantuk), and in Abu Dhabi the initial occupancy certificate |

**Scope of the completion items (`docs/research/rule-pack-sources.md` section 10, R2-17, R2-19, R2-20).** The fire safety certificate applies to every building except stand-alone private houses and villas. Connected smoke detectors apply to every home, villas included. The telecom acceptance certificate applies to new buildings, additions and alterations in every emirate. All three have an official source named and none is confirmed by a professional.

#### The computed state of a requirement

A pure domain function in `authority/domain/requirement-state.ts` computes the state from the stored columns and the evidence. It is the only code that does, and the web client reads the result, never recomputes it.

| Computed state | When | Counts as met |
| --- | --- | --- |
| `withdrawn` | `decision = withdrawn` | Ignored |
| `not_applicable` | `applicability = not_applicable` | Yes |
| `unanswered` | `applicability = unanswered` | No |
| `waived` | `decision = waived` | Yes, and listed on the owner's dashboard |
| `reapproval_needed` | An open `authority_revision_requests` row | No |
| `missing` | No evidence yet | No |
| `in_progress` | A document row is not yet complete, a permit is not yet active, or a soil investigation is not yet issued | No |
| `awaiting_acceptance` | `needs_acceptance` and the current document is not accepted | No |
| `failed` | The latest inspection of the chain is `failed` or `violation_recorded` | No |
| `open_actions` | The latest inspection passed with comments and at least one comment action is open | No |
| `expired` | The current document's `expiry_date` is before the gate's evaluation date, or the linked permit is `expired` or `cancelled` | No |
| `met` | Evidence complete, valid and, where needed, accepted | Yes |

An item with `status: informational` is computed and shown and is never counted by a gate.

#### `stage_gate_status` (class WSH, derived)

`project_id`, `gate_key`, `state` (`open` or `blocked`), `missing_count`, `expired_count`, `open_action_count`, `unanswered_count`, `unassigned_count`, `waived_count`, `coverage` (`verified`, `partial`, `none`), `evaluated_at`, `row_version`. `UNIQUE (tenant_id, project_id, gate_key)`. It is rewritten in the same transaction as any change to a requirement, a document, a linked permit status (E-16), an inspection result or action, a soil record or a revision request. When `state` changes it appends `stage_gate.state_changed.v1` to the outbox once. A gate check never trusts this row: `assertOpen` recomputes inside the caller's transaction and uses the row only to detect a change.

### 2.6 Authority inspection visits

An authority (municipality, civil defence, the health and safety authority, a utility) inspects the site. The authority never logs in (L-040). The visit host (the organisation that receives the visit on site) records it and uploads the authority's report. Everyone on the project sees the visit, the report and the comments, **including the owner** (L-045). The class is WSH. **There is no involved-parties narrowing here**: any project member with the view permission sees every row, because the policy service applies A1 only, and a user outside the project gets `404` (this repeats quality design section 2.5.1, which this design supersedes).

#### 2.6.1 `authority_inspections` (class WSH)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `ref`, `seq` | | `AIN-<project>-<seq>` |
| `authority_key` | text NOT NULL | Catalogue key. The body is never free text, except a tenant-private authority (design 02 R-1) |
| `authority_kind` | text NOT NULL | `municipality`, `civil_defence`, `hse_authority`, `utility`, `survey`, `other` |
| `inspection_type` | text NOT NULL | An `authority.inspection_type.<slug>` key, or `other` with a text in `inspection_type_note` |
| `initiator` | text NOT NULL | `requested` (a project party asked for it) or `unannounced` (the authority came) |
| `requested_at`, `requested_by_user_id` | | Null for an unannounced visit |
| `scheduled_start`, `scheduled_end` | timestamptz NULL | The exact date and time, when the authority gave one. For an unannounced visit, the time it began |
| `window_start`, `window_end` | date NULL | The period, when the authority gave only one (L-061). `CHECK`: both or neither, `window_end >= window_start`. A visit with status `scheduled` needs an exact time or a window |
| `host_org_id`, `host_user_id` | uuid NOT NULL | The organisation and user hosting the visit on our side. `host_org_id` equals `owner_org_id`. The main contractor hosts, also for a subcontractor's package, and names the subcontractor (L-061) |
| `status` | text NOT NULL | `requested`, `scheduled`, `held`, `result_recorded`, `cancelled` (section 3.2) |
| `result` | text NULL | `passed`, `passed_with_comments`, `failed`, `violation_recorded`, `not_held`. Set with `status = result_recorded`. `CHECK ((result IS NULL) = (status <> 'result_recorded'))` |
| `result_recorded_at`, `result_recorded_by` | | |
| `authority_reference` | text NULL | The authority's own reference (the number on the no-objection or the notice). Free text |
| `report_document_version_id` | uuid NULL | The authority's report. Required to record any result except `not_held` (`422 AUTHORITY_REPORT_REQUIRED`). Attachment role `authority_report`. A visit that was held and has no report stays open as an overdue item until the report is attached |
| `original_inspection_id` | uuid NULL | Composite self-foreign key. A re-inspection points at the visit it follows |
| `chain_root_id` | uuid NOT NULL | The first visit of the chain. Equals `id` for a first visit, copied from the original otherwise |
| `attempt_no` | integer NOT NULL | 1 for a first visit |
| `wbs_node_id`, `location_node_id` | uuid | The location is required. The element or area inspected |
| `requirement_id` | uuid NULL | The requirement this visit evidences. Composite foreign key |
| `linked_permit_id` | uuid NULL | A permit of design 02 (plain id, validated through `Permits`) |
| `linked_request_kind`, `linked_request_id` | text, uuid NULL | `wir` or `mir`, and its id (plain id, validated through the quality port `Quality.requestExists`). A hidden id is `422 REFERENCE_INVALID` |
| `blocker_id`, `ncr_id` | uuid NULL | Plain ids set when a blocker or an NCR was raised from this visit (sections 3.2 and 5.3) |
| `cancel_reason` | text NULL | Required when cancelled |
| pin columns | | The type entry used |

Indexes: `(tenant_id, project_id, status, scheduled_start)`, `(tenant_id, project_id, chain_root_id, attempt_no)`, `(tenant_id, project_id, requirement_id)`, `(tenant_id, project_id, location_node_id, inspection_type)`.

**Visit window notices (L-061).** The client side, the consultant and the main contractor are notified when a visit is booked, when its window opens and a set number of days before the window ends (project setting, default 3). A visit with an exact time sends the booking notice only, in addition to the existing calendar reminders.

As built (L61-VISIT): the two date notices go out only inside the period, once for each pair of dates; a period shorter than the setting sends both on its opening day. The booking notice is not sent for a visit recorded after it happened.

#### 2.6.2 `authority_inspection_attendees` (class WSH)

`inspection_id`, `side` (`contractor`, `consultant`, `authority`, `other`), `org_id` NULL, `user_id` NULL, `role_label` text (for example "Building inspector"), `attended` boolean NULL. For the authority side no account exists and **no person's name is stored**: only the role label. The report is the record. For the contractor and consultant sides the row names the organisation and, where known, the user. `CHECK (org_id IS NOT NULL OR role_label IS NOT NULL)`. A DDA structural request needs the contractor's and the consultant's engineers to attend (research section 6.1), so the inspection type entry can list `requiredAttendeeSides`, and `record-result` warns when a required side is not listed.

#### 2.6.3 `authority_inspection_actions` (class WSH)

One row per authority comment, the R-51 pattern.

| Column | Type | Notes |
| --- | --- | --- |
| `inspection_id` | uuid NOT NULL | Composite foreign key |
| `text`, `language` | text, char(2) | The comment as the authority wrote it. No price (R7) |
| `severity` | text NOT NULL | `minor`, `major`, `critical`. Set by the person who records it |
| `assigned_org_id`, `assigned_user_id` | uuid | Who fixes it. Named `assigned_*` so that it does not clash with the envelope's `owner_org_id`, the organisation that recorded the action |
| `due_on` | date NOT NULL | |
| `status` | text NOT NULL | `open`, `done`, `closed` |
| `done_at`, `done_by` | | The owner marks it done |
| `closed_at`, `closed_by` | | The visit host closes it after confirming with the authority. `CHECK ((closed_by IS NULL) = (closed_at IS NULL))` |
| `verified_by_inspection_id` | uuid NULL | The re-inspection that confirmed it. Composite foreign key |
| `workflow_instance_id` | uuid NULL | Plain id (ADR-0014 timers) |

**Rules.** The visit host who closes an action is a different user from the one who marked it done (`403 FORBIDDEN`, spec 01 R-54). An action does not close a chain by itself: a chain with `passed_with_comments` is complete only when every action is closed, and the state of the requirement stays `open_actions` until then. While any action of a chain is open, a **new chain** for the same `inspection_type` and location is refused with `422 AUTHORITY_ACTIONS_OPEN` (`params.openCount`, `params.chainRootId`). A **re-inspection linked to that chain is always allowed**, because it is how the actions are verified. This follows spec 04 R-51, which blocks the next WIR and not the verification.

#### 2.6.7 `authority_inspection_comments` (class WSH)

The consultant and the developer see every visit and can **comment** on it (binding ruling). A comment is a discussion note, not an authority comment and not an action.

| Column | Type | Notes |
| --- | --- | --- |
| `inspection_id` | uuid NOT NULL | Composite foreign key |
| `author_org_id`, `author_user_id` | uuid NOT NULL | `author_org_id` equals `owner_org_id` |
| `text`, `language` | text, char(2) | Under the platform money guard (the no-price rule of section 2.1). No CON id and no amount |
| `converted_action_id` | uuid NULL | Set when the visit host turns it into an action |

Comments are append-only. **Reading** them is open to every project member under `authority_inspection:view` (A1). **Posting** needs `authority_inspection:comment`, which is **not** in the baseline: it is held by consultant-class roles, developer-class roles and the visit host's project roles. The **visit host may turn a consultant's or a developer's comment into a comment action** (section 2.6.3) with `POST .../comments/{commentId}:convert-to-action`, which sets an owner and a due date and stores `converted_action_id`. A contractor-class user who is not the visit host gets `403 FORBIDDEN` on `POST .../comments`.

#### 2.6.4 `authority_penalties` (class WSH), `authority_penalty_amounts` (class GRT) and `authority_charges` (class PRV)

A penalty is the authority's act after a visit: a violation notice, a fine, a suspension, a stop-work order, a blocked permit or a registry action (Local Order 3 of 1999 Art. 26 and 28, Law 7 of 2025; research section 6.1). The **fact** is site status and every project member sees it, with its cause, the authority and the party responsible. The **amount** lives apart (AA-8).

**Who reads a fine amount (L-061).** The client side, the main contractor and a penalised organisation with a login, by grant. The consultant does not. The database enforces this, not the screen. The main contractor records the amount, also for a record-only subcontractor. Fees of every other kind stay with the paying organisation alone.

`authority_penalty_amounts` (GRT): `penalty_id` (composite foreign key, one row per penalty), `amount_minor bigint CHECK (amount_minor > 0)`, `currency char(3)`, `receipt_no` text NULL, `paid_on` date NULL. The amount is entered by a person from the notice or receipt and is never computed.

`authority_penalties` (WSH):

| Column | Type | Notes |
| --- | --- | --- |
| `ref`, `seq` | | `APN-<project>-<seq>` |
| `inspection_id` | uuid NOT NULL | Composite foreign key |
| `kind` | text NOT NULL | `violation_notice`, `fine`, `suspension`, `stop_work`, `permit_block`, `registry_action`, `other` |
| `issued_on` | date NOT NULL | |
| `issued_to_org_id` | uuid NOT NULL | The organisation the authority addressed. Equals `owner_org_id` of the matching PRV row |
| `status` | text NOT NULL | `notified`, `under_appeal`, `resolved`, `rescinded` |
| `cause` | text NOT NULL | What the authority says it was for. No price |
| `responsible_org_id` | uuid NOT NULL | The party responsible, which may be a record-only subcontractor (L-061) |
| `effect_from`, `effect_to` | date NULL | The period of a suspension or stop-work order. Time only. `CHECK (effect_to >= effect_from)` |
| `legal_basis_text` | text NULL | Free text citing the instrument. No price |
| `notice_document_version_id` | uuid NOT NULL | The notice. Attachment role `authority_notice` |
| `amount_recorded` | boolean NOT NULL DEFAULT false | True when a row exists in `authority_penalty_amounts` (GRT). A flag, like `has_cost` in the blocker design. It lets the consultant's screen say that an amount is recorded without revealing it |

`authority_charges` (PRV): `owner_org_id` (the payer), `charge_kind` (`inspection_fee`, `reinspection_fee`, `late_request_fee`), `inspection_id` (composite foreign key), `amount_minor bigint CHECK (amount_minor > 0)`, `currency char(3)`, `receipt_no` text NULL, `paid_on` date NULL, `reimbursable` boolean NOT NULL DEFAULT false. `UNIQUE (tenant_id, owner_org_id, receipt_no) WHERE receipt_no IS NOT NULL`. Read and write need `noc:view_fee` plus `noc:edit` for the writer (question T-6 asks for a dedicated permission). The DDA late-request fee and the DDA third-request fee on the same member (AED 2,000, DDA structural inspection page) are charges of kind `late_request_fee` and `reinspection_fee`. The amount is entered by a person from the receipt and is never computed.

**Where money can go next.** A penalty that the main contractor passes to a subcontractor is a back-charge in spec 05 (R2). That is a CON row on the subcontract that holds its own amount and a plain `penalty_id` that points at this WSH row. The WSH row never learns that it was back-charged beyond the event the back-charge module publishes. The fitness test (R7) therefore never meets a CON id here.

**As built (L61-FINE).**

- "The client side" of an amount is the `developer` party type. The PMC and the cost consultant are not granted it, in line with who reads a price elsewhere.
- The notice states the amount. It is its own attachable record type, `authority_penalty_notice`, filed on the visit, and only the parties of the amount read it. This replaces the attachment role `authority_notice` on a WSH record. The column is `notice_attachment_id`.
- The visit host changes where a penalty stands, with a reason (`POST /authority-penalties/{id}/status`). A rescinded penalty does not change again.
- The charges of `authority_charges` were built next, with M12-4a: see below.

**Charges as built (M12-4a, first part).**

- One charge per company, visit and kind, typed with `PUT …/charges/{kind}`; typing it again
  corrects it. A receipt number is used once by a company.
- A company that paid nothing reads an empty list, not `404`: the payer needs the same answer before
  it types its first fee. Nobody learns of another company's fee either way.

**What a penalty does beside recording itself.**

- A `stop_work` or `suspension` with an `effect_from` and `effect_to` publishes `authority_penalty.recorded.v1` with those dates (and no amount). The progress report design (PR #75) can turn it into a delay event of cause `authority` (E-23). This design does not create the delay event.
- It offers, and does not force, a blocker through the `Blockers` port (section 5.3).
- It appears on the project's inspection feed for every project member.

#### 2.6.5 Casting windows

A structural no-objection is valid for a limited period. DDA's structural inspection returns a "no objection for the inspection". The one-week casting window comes from a **third-party copy of the DDA form**: the official DDA structural inspection page does not show the one-week rule (research finding 4 and DXB-25 said VERIFIED for DDA, which the leader review downgraded). The rule is therefore **PARTIAL** and its clock entry sits in the candidate pack, so in production no casting window is created until the rule is verified on an official source. **Do not confuse it with the DDA completion rule**: the building completion certificate page has a different 7-day rule, that the completion request is due within 7 days of the final structural inspection. That one is not modelled as a clock here and is listed in section 14.3.

`casting_windows` (class WSH):

| Column | Type | Notes |
| --- | --- | --- |
| `inspection_id` | uuid NOT NULL | The passing visit. Composite foreign key |
| `wbs_node_id`, `location_node_id` | uuid | The element. Copied from the visit |
| `valid_from` | timestamptz NOT NULL | The result time |
| `valid_until` | timestamptz NOT NULL | Computed at insert from the `authority.clock.casting_window` rule (P-12, UAE calendar days) and stored. Never recomputed |
| `window_days` | integer NOT NULL | The rule's days at the time, for display |
| `status` | text NOT NULL | `open`, `cast`, `expired`, `superseded` |
| `cast_on` | date NULL | Recorded by the contractor, or taken from the quality pour record when the port exists |
| `cast_after_window` | boolean NOT NULL DEFAULT false | Set when `cast_on` is after `valid_until`. A flag and a notification, never a refusal (AA-9) |
| `superseded_by_window_id` | uuid NULL | A newer window for the same element |
| pin columns | | |

`UNIQUE (tenant_id, project_id, wbs_node_id, location_node_id) WHERE status = 'open'`: one open window per element. A new passing visit of the same type for the same element supersedes the open one. A job (hourly) moves `open` to `expired` when `valid_until` passes and inserts into `casting_window_alerts_sent` with `ON CONFLICT DO NOTHING` first, sending a notification only when the insert wins, so a job run twice sends one alert per offset (the pattern of design 02 section 3.10). Offsets come from the clock entry (`alertOffsetsHours`). A window exists only where a rule exists: when `authority.clock.casting_window` has no entry for the project's jurisdiction, no window is created and the visit is recorded as it is. The code finds out by listing the key family (`registry.list`), never by catching `RULE_NOT_FOUND`.

**Constraint.** An open window is invisible to look-ahead, which is correct. An **expired** window with no cast recorded registers a constraint through P-04 (`ConstraintProvider.forActivity`): "casting window expired, re-inspection needed" on the linked activity. A project setting `casting_window_enforcement` (`warn` default, or `block`) lets quality ask `AuthorityClearance.forPour` (section 5.3) before it accepts a new pour request. With `block` the answer `expired` or `none` makes the quality use case return `422 CASTING_WINDOW_NOT_OPEN`.

**As built (M12-4a, casting windows).**

- The rule is `authority.clock.casting_window`, schema 1: `days` and `inspectionTypes`. The types
  that open a window are listed on it, because no `authority.inspection_type` entry is read yet.
- The last of the days still counts: the window ends at the UAE midnight that closes it. No source
  says whether day seven is inclusive (section 14.3); a verified rule may change this.
- `expired` is read from the clock and not stored, so no job is needed for the state. A window
  stores no host: the company that hosts the visit now records the pour.
- `GET /casting-windows` (paged) and `POST /casting-windows/{windowId}/record-cast` with `If-Match`.
- Not built: the alerts and their job, the notice to the consultant of a late pour,
  `casting_window.changed.v1`, `AuthorityClearance`, the constraint provider and the screen.

#### 2.6.6 The inspection type entry

`authority.inspection_type.<slug>`, for example `structural_pour`, `piling`, `shoring`, `demolition`, `periodic_site`, `hse_site`, `fire_systems_installation`, `electrical_connection`, `pre_completion_joint`, `final_survey`, `phase_closure_report`, `other`:

```json
{
  "schema": 1,
  "title": { "en": "Structural inspection before a pour", "ar": null },
  "authorityKinds": ["municipality"],
  "initiator": "requested",
  "requiredAttendeeSides": ["contractor", "consultant"],
  "reportRequired": true,
  "createsCastingWindow": true,
  "supportingDocumentsNote": "Scaffold certificate, soil laboratory letter, piling certificate, ready-mix conformity certificate, cube and steel results with the consultant's letter",
  "authorityTurnaround": { "kind": "next_working_day", "source": "research DXB-25" }
}
```

`supportingDocumentsNote` is guidance shown on the request, in the entry's own words, not a checked list (the research gives the list for DDA). `authorityTurnaround` is the authority's service level, shown for planning, never enforced on our side.

### 2.7 Soil investigation

Dubai Administrative Resolution 37 of 2021, Art. 57 (VERIFIED, research DXB-05): the laboratory must be licensed, accredited and approved by Dubai Municipality and by the Emirates International Accreditation Centre (EIAC), a licensed geotechnical engineer signs the report, and the consultant must witness the investigation. DDA Circular 645 folds the soil report into the final design approval, shoring, piling and excavation applications from 1 January 2026 (VERIFIED, DXB-06). The Abu Dhabi laboratory accreditation (ENAS, ISO/IEC 17025) and the RAK laboratory accreditation (ILAC) are PARTIAL. Sharjah requires a soil report with no stated laboratory rule (VERIFIED for the requirement). The record serves all of them with data.

`authority.soil_investigation` (one entry per jurisdiction):

```json
{
  "schema": 1,
  "accreditationBodies": ["EIAC"],
  "laboratoryApprovalRequired": true,
  "geotechEngineerLicenceRequired": true,
  "witnessRequired": true,
  "witnessPartyTypes": ["lead_consultant", "supervision_consultant"],
  "reportContents": ["bearing_capacity", "groundwater_level", "chemical_tests", "borehole_layout"]
}
```

`soil_investigations` (class WSH):

| Column | Type | Notes |
| --- | --- | --- |
| `ref`, `seq` | | `SOI-<project>-<seq>` |
| `status` | text NOT NULL | `planned`, `in_progress`, `report_issued`, `superseded` |
| `commissioned_by_org_id` | uuid NULL | Normally the owner through the consultant (UNVERIFIED, research DXB-05). Free to set |
| `lab_org_id` | uuid NULL | The laboratory as a record-only participant, when one exists (R2 login). Null in R1 is normal |
| `lab_name` | text NOT NULL | As on the report |
| `lab_licence_no` | text NULL | The laboratory's licence |
| `lab_accreditation_body` | text NULL | One of the entry's `accreditationBodies` |
| `lab_accreditation_no`, `lab_accreditation_valid_to` | text, date | The accreditation on the date of the tests. `422 SOIL_LAB_ACCREDITATION_INVALID` when the entry requires it and the number is empty, the body is not allowed, or `valid_to` is before `tested_on` |
| `lab_approved_by_authority` | boolean NULL | The authority's laboratory approval, as stated on the report (where `laboratoryApprovalRequired`) |
| `geotech_engineer_licence_no` | text NULL | The licence the report is signed under. `422 SOIL_ENGINEER_LICENCE_REQUIRED` when the entry requires it and this is empty. **The engineer's name is not stored**, only the licence number, so no personal name lands in a WSH row. The signed report holds the name |
| `witness_org_id`, `witness_user_id` | uuid NULL | The consultant who witnessed |
| `witnessed_on` | date NULL | |
| `witness_signature_event_id` | uuid NULL | The U-14 signature event of the witness. `422 SOIL_WITNESS_REQUIRED` when the entry requires it and any of these three is empty, or when `witness_org_id` is not of a type in `witnessPartyTypes` |
| `tested_on` | date NULL | |
| `borehole_count`, `max_depth_m` | integer, numeric NULL | Optional summary values that feed the structural design |
| `bearing_capacity_kpa`, `groundwater_depth_m` | numeric NULL | |
| `chemical_tests_included` | boolean NULL | |
| `report_no`, `report_date` | text, date NULL | The laboratory's report number and date |
| `report_document_version_id` | uuid NULL | The report. Attachment role `soil_report` |
| `borehole_plan_document_version_id` | uuid NULL | Attachment role `soil_borehole_plan` |
| `superseded_by_id` | uuid NULL | A repeat investigation replaces an earlier one |
| pin columns | | The entry used |

Moving to `report_issued` runs the three checks above and also needs the report document. The use case collects the rules from the entry for the project's jurisdiction. When there is no entry the checks that depend on it do not run and the record can still be issued, because a tenant in an unseeded emirate must not be blocked (question T-2).

`soil_investigation_links` (class WSH): `soil_investigation_id`, `linked_kind` (`requirement` or `permit`), `linked_id` (plain id, validated through the owning module). It records that the report is an input to the final design approval, a shoring permit or a piling application. The soil requirement is met when a linked investigation is `report_issued` and not superseded.

### 2.8 Recurring third-party certificates

DM Safety Guide for Construction Works, 2-15 (VERIFIED, research DXB-29): cranes and lifting equipment every 12 months, rigging every 6 months, hoists every 6 months with 3-monthly checks, scaffolds every 6 months and after alteration, pressure vessels every 12 months, operators every 12 months. A changed machine voids the old certificate.

The expiry watchtower is designed in the staff-documents design (branch `claude/p4-design-staff-documents`, not pushed when this was written). This design **does not build a second one**. It assumes of that design only a port with this meaning, to be aligned when the branch lands (question T-3):

```ts
interface ExpiryWatchtower {
  register(tx: Tx, input: {
    subjectKind: 'site_item_certificate';
    subjectId: Uuid;
    ownerOrgId: Uuid;
    validTo: IsoDate;
    titleKey: string;
  }): Promise<{ watchId: Uuid }>;
  unregister(tx: Tx, watchId: Uuid): Promise<void>;
}
```

The watchtower sends the offsets and raises its own status event. This module consumes that event to flag the item and, where a permit-to-work check needs it later (spec 04 R-24, R-25, R2), to answer "is there a valid certificate".

The rule entry `authority.recurring_certificate.<category>`:

```json
{ "schema": 1, "title": { "en": "Tower crane", "ar": null }, "intervalMonths": 12,
  "interimCheckMonths": null, "issuerKind": "accredited_inspection_body",
  "voidedOn": ["alteration", "relocation_note_unverified"] }
```

Only what the research states is in an entry: the interval, the 3-monthly hoist check, and "after alteration" for scaffolds and "a changed machine voids the old certificate". `relocation_note_unverified` is a placeholder name and is not seeded.

Two tables (class WSH), a minimal R1 register because the safety guide requires the records on site:

- `site_certified_items`: `ref` (`SCI-<project>-<seq>`), `category` (`crane`, `rigging`, `hoist`, `scaffold`, `pressure_vessel`), `label`, `serial_no` NULL, `owner_org_id` (the envelope column: the contractor or subcontractor that owns the item), `location_node_id` NULL, `in_service_from` date, `status` (`in_service`, `out_of_service`, `altered`), `current_certificate_id`.
- `site_item_certificates`: `item_id`, `issuer_name` (the accredited body, no account), `issuer_accreditation_ref` NULL, `certificate_no`, `issued_on`, `valid_to`, `interim_check_due_on` NULL, `document_version_id`, `voided_on` NULL, `void_reason` NULL, `watch_id`.

`422 CERTIFICATE_INTERVAL_EXCEEDED` when `valid_to` is later than `issued_on` plus the entry's `intervalMonths`. Recording an alteration voids the current certificate (`voided_on`, `void_reason`) and unregisters its watch. **Operators' certificates** are person records and belong to the staff-documents design.

### 2.9 Statutory clocks

A clock is a period the law sets. Its definition is a rule entry and its running instance is a row. The module never computes a date outside P-12 (`Calendar.addBusinessTime`, `Rules`, spec 01 §6.6).

`authority.clock.<slug>`:

```json
{
  "schema": 1,
  "title": { "en": "Casting window", "ar": null },
  "subjectKind": "authority_inspection",
  "start": "authority_inspection.result_recorded",
  "stop": "casting_window.cast_recorded",
  "duration": { "unit": "days", "count": 7 },
  "calendar": "calendar_days",
  "onLapse": "flag",
  "alertOffsetsHours": [48, 24],
  "recurring": false
}
```

`duration.unit` is `hours`, `days`, `working_days`, `weeks` or `months`. `calendar` is `calendar_days` or `working_days`. `onLapse` is only `flag` (set the state, alert, add the constraint): **no clock ever cancels a permit, closes a gate or refuses a command on its own** (AA-10). Only the authority cancels a permit.

`statutory_clocks` (class WSH): `clock_key`, `subject_kind` (`authority_inspection`, `permit`, `permit_submission`, `project`, `periodic_report_series`, `incident`), `subject_id`, `started_at`, `due_at` (both timestamptz), `state` (`running`, `met`, `lapsed`, `cancelled`), `met_at`, `lapsed_at`, `recurrence_index` integer DEFAULT 0, pin columns. `UNIQUE (tenant_id, project_id, clock_key, subject_kind, subject_id, recurrence_index)`, so a replayed event starts the same clock once. `statutory_clock_alerts_sent` (class WSH): `clock_id`, `offset_hours`, `sent_at`, unique on the pair.

The clocks in the research, with the label that decides whether the entry may enter the verified pack:

| Clock | Starts | Duration and effect | Source | Label |
| --- | --- | --- | --- | --- |
| `casting_window` | A passed structural inspection | 7 calendar days (DDA, from a third-party copy of the form). Then re-inspect | Third-party copy of the DDA form. The official DDA page does not show it | PARTIAL. Dubai Municipality route PARTIAL. Whether day 7 is inclusive is not stated. Not the DDA completion 7-day rule |
| `resubmission_dewa_noc` | The DEWA building NOC is returned | 30 days to resubmit, or it is cancelled | DEWA building NOC page (403 on fetch, search excerpt) | PARTIAL |
| `drawings_validity_no_permit` | Approved engineering drawings issue | 9 months, extendable within 1 working day if the permit is not issued | DM services page (spec 02 UR-1) | VERIFIED |
| `permit_cancellation_no_start` | The building permit is issued | 3 months without work starting: the permit may be cancelled | Local Order 3 of 1999 Art. 9(c) as quoted by the fetch tool | **UNVERIFIED** until the current text is read (below) |
| `permit_cancellation_halt` | Works stop on a permitted site | More than 3 months stopped: the permit may be cancelled | Same | **UNVERIFIED** (below) |
| `event_report_no_start` | The licence or permit is issued | 6 months with no work: an event report is due (spec 03 §7) | DM Circular 11-6-1 as summarised in spec 03 §7 | **UNVERIFIED** (below) |
| `event_report_halt` | Works halt | More than 3 consecutive months: an event report is due (spec 03 §7) | Same | **UNVERIFIED** (below) |
| `periodic_report_interval` | The building permit is active, then each filing | At least one consultant inspection report every 14 days until the completion certificate | DM Circular 11-6-1 (spec 03 §7, G10 research) | VERIFIED for the 14 days and the Dubai BPS channel, per spec 03 §7. The form fields are not published |
| `accident_written_report` | A reportable accident | Dubai Municipality only: written report within 72 hours, notice immediately, record kept 5 years. DDA zones: 1 and 5 working days. Other emirates differ: `04-hse-incidents.md` section 2.1 | Safety Guide 2-4-5 | VERIFIED |

**Second pass on the permit clocks.** Local Order 3 of 1999, Art. 9, is now named as an official source for the three-month cancellation (`docs/research/rule-pack-sources.md` section 10, R2-05). The six-month event report of Circular 11-6-1 was not found. The four clocks stay in the candidate pack until a professional confirms them.

**The six-month and three-month conflict (flagged for the leader).** Spec 03 §7 says the Dubai event report applies when no work starts within **six months** of the licence. Local Order 3 of 1999 Art. 9(c) says, as the fetch tool quoted it, that a permit may be cancelled if works do not start within **three months**. These may be two different obligations (a cancellation power of the authority and a reporting duty of the consultant), or one of them may be out of date, or the Local Order may have been amended. No source in the repository settles it. This design therefore models them as four separate clocks, so that either reading is representable, marks all four **UNVERIFIED**, and keeps them in the candidate pack (not read in production) until someone reads the current text on `dlp.dubai.gov.ae` and the circular text on the DM media host in a browser. Spec 03 §7 should carry the same label (section 13.3).

### 2.10 The two Dubai Municipality circulars

#### 11-3-1: the site reviewing file (checklist profile)

DM Circular 11-3-1 of 2021 requires the contractor and the consultant to attach a "site reviewing file" in Dubai BPS (G10 research section 2.6 and spec 03 §7). It is a **checklist over records that already exist**, so it adds no evidence table. `authority.checklist.dxb_dm_11_3_1` lists twelve items, each pointing at the register that holds its evidence:

| No. | Item (spec 03 §7) | Evidence in this platform |
| --- | --- | --- |
| 1 | Building permits | Requirements of kind `permit` met (design 02) |
| 2 | Demarcation certificates | Requirement `construction_demarcation_certificate` (document, obtained by the main contractor) |
| 3 | Record of the periodic inspection reports | `periodic_inspection_reports` of the project, all filed (2.10, below) |
| 4 | Pre-casting review record | The chains of `authority_inspections` of type `structural_pour` |
| 5 | Record of all subcontractors working on site | `ParticipantDirectory.subcontractorsOnSite(projectId)`, listed with their licence activity where the platform holds it (G10 research, implication 7) |
| 6 | Thermal insulation materials record | Requirement `thermal_insulation_record` (document) |
| 7 | Soil bearing confirmation letter | Requirement `soil_bearing_letter` (document) |
| 8 | Pile inspection record | The chains of `authority_inspections` of type `piling` |
| 9 | Concrete inspection results | Requirement `concrete_test_results` (document: the contractor's summary letter and attachments) |
| 10 | Electric heater certificates | Requirement `electric_heater_certificates` (document) |
| 11 | Contractor undertakings | Requirement `contractor_undertakings` (document) |
| 12 | Other documents | Free uploads against the checklist, informational |

The checklist is **advisory in R1**: it is a readiness view and an export, not a gate. DM requires the file in Dubai BPS, but the research does not say at which step, so the gate binding is UNVERIFIED (question T-4). `GET /v1/projects/{projectId}/site-reviewing-file` returns each item with its state. `POST ...:export` is an ADR-0017 document job (`commercialScope: none`) that produces an index PDF listing each item with its reference, date and attachment title. It does not merge the files. The whole entry is VERIFIED for its twelve items (spec 03 §7, G10 research) and UNVERIFIED for the step it belongs to.

#### 11-6-1: the consultant's periodic inspection report (filing record and report profile)

DM Circular 11-6-1 of 2021: the consultant's registered engineers file a periodic site inspection report through Dubai BPS **at least once every two weeks**, on a form approved by DM Building Control, from permit issue to the completion certificate, and event reports in the cases of section 2.9 (VERIFIED for the two-week cycle and the channel, per spec 03 §7). The form field list is not published (UNVERIFIED). So the platform does two things and invents no form:

1. **The filing record**, `periodic_inspection_reports` (class WSH): `ref` (`PIR-<project>-<seq>`), `period_start`, `period_end`, `consultant_org_id` (the filer, equals `owner_org_id`), `filed_on` date, `channel` (`dubai_bps` or `other`), `authority_reference` text NULL, `report_document_version_id` NOT NULL (the filed copy, attachment role `periodic_inspection_report`), `kind` (`periodic` or `event`), `event_reason` NULL (`no_start`, `halt`). Periods of one project do not overlap (`422 PERIODIC_REPORT_PERIOD_OVERLAP`). A filing starts the next `periodic_report_interval` clock instance.
2. **The report profile** `dxb.dm.periodic_inspection` of spec 03 §7.5 (`template_pending`, banner "format not officially verified", AC-18). The progress report design (PR #75) generates its content from the daily logs, inspections and quality records. This design supplies the cadence and the filed copy, so the profile can show "last filed on, next due on".

A lapse of the 14-day clock notifies the consultant's resident engineer, the consultant firm's lead, and the host. It is not a blocker and does not stop work.

## 3. State machines, permissions and separation of duties

Permission strings below are written `resource:action`. Where the string exists in spec 01 §3.3 it is used as it is. Where it does not, it is marked **(request)** and listed in section 13.4. An ABAC mark (A1 to A9) is a condition of spec 01 §3.2. A1 is project membership. A2 is party and organisation: `owner_org` or `assigned_org` of the record is the user's own.

### 3.1 Requirement and document

A requirement has no state machine of its own: its state is computed (section 2.5). The commands below change the stored columns.

| Command | Who | Permission | ABAC and rule |
| --- | --- | --- | --- |
| Generate or refresh | System, or a senior seat of the host (below) | `noc:approve` or `noc:accept` | Idempotent, additive (section 2.4). The system acts as the platform, not as a user |
| Answer applicability | A senior seat of the host, or the obtaining organisation | `noc:edit` for the obtainer | A1, A2 for the obtainer. `not_applicable` needs a reason. A `required` entry cannot be set `not_applicable` by this command: it needs the waiver. Only the host drops an item that is already settled as applying |
| Reassign the obtainer | A senior seat of the host (developer side or consultant side, L-043) | `noc:approve` or `noc:accept` | The new organisation's party type must be in `allowed` (`422 OBTAINED_BY_NOT_ALLOWED`). Reason required. Audited |
| Upload a document | The obtaining organisation, the host, or the main contractor (any stage) | `noc:create` | A1, A2. `422 UPLOADER_NOT_RESPONSIBLE_PARTY`, `422 DUPLICATE_AUTHORITY_REFERENCE`, `422 REQUIREMENT_DEPENDENCY_UNMET` when a `dependsOn` item is not met |
| Accept a document | The consultant or PMC | `noc:accept` **(request)**. Interim: `noc:record_decision` is the contractor's recording step, so acceptance is not enabled until the request lands | A1. Only when `needs_acceptance` |
| Mark not applicable | A holder of `noc:close` (design 02 interim, CR-7) | `noc:close` | Conditional entries only. Reason required |
| Request a waiver | The host or the obtainer | `noc:edit` | Starts `02.authority_waiver` with a reason (section 4) |
| Decide a waiver | A developer-side approver (or the PMC within a delegated authority, question OQ-4 of PR #83) | `noc:approve` | Engine step. `actor_not` the requester. A waiver of a `statutory` entry is allowed and is always shown on the owner's dashboard |
| Open a revision request | System, through the port of section 5.4 | none (a port call) | Idempotent on the source |
| Close a revision request | The obtaining organisation | `noc:edit` | Needs a new document version or a reason |

**Who "the host" is on these routes (M12-2a).** A seat of the host organisation that holds
`noc:approve` or `noc:accept` (a project director, a resident engineer, a lead design manager).
`project:edit` and `noc:edit` are held on a project seat by contractor roles alone, and the host is a
developer or a consultant (L-084), so neither can mark the host. This seat saves the project facts,
refreshes the list, sets obtainers and may answer or drop an item. No role grant changes.

### 3.2 Authority inspection

```mermaid
stateDiagram-v2
    [*] --> Requested: visit host requests a visit
    [*] --> Held: authority came unannounced (visit host records it)
    Requested --> Scheduled: authority confirms a date
    Requested --> Cancelled: visit host cancels with reason
    Scheduled --> Cancelled: visit host cancels with reason
    Scheduled --> Held: visit took place
    Held --> ResultRecorded: visit host records result and uploads report
    Scheduled --> ResultRecorded: not held (reason, no report)
    ResultRecorded --> [*]
    Cancelled --> [*]
```

| Transition | Who | Permission | ABAC and rule |
| --- | --- | --- | --- |
| Create (Requested) | The main contractor, naming the subcontractor for its package | `authority_inspection:create` **(request)**, interim `wir:create` | A1, A2. The inspection type must exist in the project's jurisdiction or be `other`. `requirement_id` is optional |
| Create (Held, unannounced) | Same | Same | `initiator = unannounced`. `scheduled_start` is the time the visit began |
| Schedule | Visit host | `authority_inspection:edit` **(request)**, interim `wir:edit` | Visit host only until a result is recorded. `scheduled_start` required |
| Cancel | Visit host | Same | Not after `held`. Reason required |
| Mark held | Visit host | Same | |
| Record result | Visit host | `authority_inspection:record_result` **(request)**, interim `wir:edit` | Result other than `not_held` needs `report_document_version_id` (`422 AUTHORITY_REPORT_REQUIRED`). `passed_with_comments` needs at least one comment action. `not_held` needs a reason and no report. Audited with the file hash |
| Add an attendee | Visit host | `authority_inspection:edit` | |
| Raise a comment action | Visit host | `authority_inspection:record_result` | Part of recording the result, or added later while the chain is open |
| Mark an action done | The action's owner | `authority_inspection:action_done` **(request)** | A2 on `assigned_org`, the action's owner organisation |
| Close an action | Resident engineer or project director | `authority_inspection:close_action` | A different user from the one who marked it done (`403 FORBIDDEN`, spec 01 R-54) |
| Request a re-inspection | Visit host | `authority_inspection:create` | Only when the original result is `failed`, `passed_with_comments` or `violation_recorded` (`422 REINSPECTION_NOT_ALLOWED`). Creates a new row with `original_inspection_id`, `chain_root_id` and `attempt_no + 1` |
| Record a penalty | Visit host | `authority_inspection:record_result` | Needs a result recorded. The notice file is required |
| Record a fine amount | The main contractor, or a penalised organisation with a login | `authority_inspection:record_result` and a grant | GRT. Section 2.6.4 |
| Record a fee | The paying organisation | `noc:view_fee` and `noc:edit` | PRV. Section 2.6.4 |
| View | Every project member | `authority_inspection:view` **(request, baseline)**, interim `wir:view` | A1 only. No other narrowing (L-045). A caller outside the project gets `404` |

**Result effects.**

| Result | Effects in the same transaction |
| --- | --- |
| `passed` | The chain is complete. If the type has `createsCastingWindow` and a clock entry exists, an open `casting_windows` row is created and the previous open window of the element is superseded. The requirement state is recomputed. Publishes `authority_inspection.result_recorded.v1` |
| `passed_with_comments` | As `passed`, but every comment is an action and the requirement state is `open_actions` until all are closed. A casting window is created (the pour is released, as a released hold point stays released in R-51) |
| `failed` | No casting window. Any authority comments become actions as for `passed_with_comments`. The requirement state is `failed`, and `failed` takes precedence over `open_actions`: the screen shows "failed" with the count of open actions beside it, never "open actions" alone. The result screen **offers** a re-inspection request, an NCR through quality, and a blocker through the `Blockers` port. None is forced. The host chooses |
| `violation_recorded` | As `failed`. The screen also offers a penalty record |
| `not_held` | Nothing else changes. The requirement state is unchanged |

A `failed` or `violation_recorded` chain stays `failed` until a later visit in the same chain is `passed` (or `passed_with_comments` with every action closed).

**Ruled in review (M12-3a):**

- The next attempt follows the latest visit that was judged. A later attempt that was cancelled or not held does not end the chain.
- A pass counts only when its report is clean; until then the item is `in_progress`. A report the scan refused allows a further attempt.
- Recording a result ends a pending waiver request.
- Where the item needs acceptance, a pass leaves it `awaiting_acceptance`. One person never records the result and accepts it.
- Whoever once marked a comment done never confirms it, also after it was sent back.
- The latest event counts for a waiver: a visit that failed or recorded a violation ends a waiver
  granted before it, and the item is open again.
- A chain whose host left the project is not left stuck. The only active main contractor takes it
  over; with more than one, a senior seat of the client side or of the host company names it. Every
  visit of the chain and the old company's open comments move, and open work is asked for again.

### 3.3 Soil investigation

| Transition | Who | Permission | Rule |
| --- | --- | --- | --- |
| Create (`planned`), edit while not issued | The consultant, or the main contractor on the owner's behalf (UNVERIFIED, research DXB-05) | `soil_investigation:create`, `soil_investigation:edit` **(request)** | A1 |
| Record the witnessing | The consultant | `soil_investigation:witness` **(request)** | A witness organisation must be of a party type in `witnessPartyTypes`. Needs a signature event (U-14) |
| Issue the report (`report_issued`) | The consultant | `soil_investigation:edit` | The three checks and the report file (section 2.7). `422 SOIL_LAB_ACCREDITATION_INVALID`, `422 SOIL_WITNESS_REQUIRED`, `422 SOIL_ENGINEER_LICENCE_REQUIRED` |
| Supersede | The consultant | Same | A repeat investigation replaces one. Links move to the new record |
| Link to a requirement or permit | The consultant or the obtainer | Same | `soil_investigation_links` |
| View | Every project member | `soil_investigation:view` **(request, baseline)** | A1 |

### 3.4 Certified items and periodic reports

| Command | Who | Permission | Rule |
| --- | --- | --- | --- |
| Register an item | The main contractor, naming the owning organisation | `site_certified_item:create` **(request)** | A1, A2 |
| Add a certificate | Same | `site_certified_item:edit` **(request)** | `422 CERTIFICATE_INTERVAL_EXCEEDED`. Registers the watch |
| Record an alteration | Same | Same | Voids the current certificate and unregisters its watch |
| File a periodic report | The consultant's resident engineer | `periodic_report:create` **(request)** | A1, A2. `422 PERIODIC_REPORT_PERIOD_OVERLAP`. Starts the next clock |
| View | Every project member | `site_certified_item:view`, `periodic_report:view` **(request, baseline)** | A1 |

## 4. Workflow use (ADR-0014)

This module registers two record types at boot with `registerRecordType` and never writes engine tables. A decision is an engine call and not a route of this module (ADR-0014 D1). The module's `RecordStateHandler` runs inside the engine's transaction and writes this module's tables, so a record and its workflow cannot disagree. ADR-0014 is a proposal (PR #43): the shapes below follow the usage of the quality and document-control designs.

| Template key | One instance is | Steps | Cycle means |
| --- | --- | --- | --- |
| `02.authority_waiver` | One waiver request on a requirement | `approve`: `noc:approve`, assignee rule `role_in_participant` with the contract role `employer`, outcomes `approved`, `rejected`. Constraint `actor_not: ["instance.submitter"]`. SLA 3 working days, escalation to the PMC. The reason travels in the record, not in the facts | 1 |
| `04.authority_action` | One comment action | `fix` (assignee the action's owner, `authority_inspection:action_done`), then `confirm` (a holder of `authority_inspection:close_action`: the consultant's resident engineer or the developer's project director, never the contractor, `actor_not: ["step:fix.actor"]`). No SLA and no escalation yet: the engine takes no due date per record, so the action's `due_on` says what is late | Round n: a rejected `confirm` returns the action to `fix` |

Facts handed to the engine are identifiers and small enumerations only (ADR-0014 D1): `requirementId`, `severity`, `stage`, `gate`, `authorityKind`. No free text, no personal data, no amount.

**The state handler.** For each outcome it runs in the engine's transaction: it updates the requirement or the action, recomputes `stage_gate_status`, writes the audit event and appends the outbox events of section 7. If any step throws, the decision rolls back. It is idempotent: a replayed decision with the same `Idempotency-Key` returns the stored response (ADR-0014 D8).

**What this design needs of the engine.** Nothing beyond what the quality and document-control designs already request: start a cycle at a named step, a handler that can refuse a decision with a problem code, and a module-initiated close with a reason (open question T-4 of the quality design). A waiver that is rejected closes the instance and leaves the requirement `open`.

## 5. Ports

### 5.1 `StageGate` (provided)

```ts
type StageGateKey = 'permit_application' | 'site_start' | 'completion_request' | 'handover';

type RequirementState =
  | 'withdrawn' | 'not_applicable' | 'unanswered' | 'waived' | 'reapproval_needed'
  | 'missing' | 'in_progress' | 'awaiting_acceptance' | 'failed'
  | 'open_actions' | 'expired' | 'met';

interface GateItem {
  requirementId: Uuid;
  requirementKey: string;
  title: { en: string; ar: string | null };
  state: RequirementState;
  stage: 'PD' | 'DS' | 'BC' | 'CN' | 'TC' | 'CP';
  obtainedByOrgId: Uuid | null;          // null = unassigned
  evidence?: { kind: 'document' | 'permit' | 'inspection' | 'soil_investigation'; id: Uuid };
  expiresOn?: IsoDate;
}

interface GateResult {
  gate: StageGateKey;
  state: 'open' | 'blocked';
  coverage: 'verified' | 'partial' | 'none';
  counts: { missing: number; expired: number; openActions: number; unanswered: number; unassigned: number; waived: number };
  items: GateItem[];                      // informational items are listed with their state and never counted
  packs: PackRef[];                       // the pins used
}

interface StageGate {
  evaluate(tx: Tx, input: { projectId: Uuid; gate: StageGateKey; asOf: IsoDate }): Promise<GateResult>;
  /** Throws 422 MANDATORY_APPROVAL_MISSING with the counts and at most 20 items when state is blocked. */
  assertOpen(tx: Tx, input: { projectId: Uuid; gate: StageGateKey; asOf: IsoDate }): Promise<void>;
}
```

`evaluate` and `assertOpen` read the requirement rows and their evidence inside the **caller's** transaction and session, so the policy and the tenant variables are those of the request. They never read `stage_gate_status` for the answer. `asOf` is a UAE calendar day (`toUaeCalendarDate`). Callers: design 02 (the `:submit` of a permit with a `submitGuard`), spec 01 (the stage command), and this module's own handover port.

### 5.2 `HandoverGate` (provided, called by quality)

The taking-over certificate request needs, besides spec 04's hold points and snags, the building completion certificate, the civil defence completion certificate and the utility connections recorded (L-040, L-045, research finding 5).

```ts
interface HandoverReadiness extends GateResult {
  gate: 'handover';
  /** The completion outputs that must exist, as a short list for the screen. */
  outputs: Array<{ requirementKey: string; state: RequirementState }>;
}

interface HandoverGate {
  evaluate(tx: Tx, input: { projectId: Uuid; asOf: IsoDate }): Promise<HandoverReadiness>;
  /** Throws 422 MANDATORY_APPROVAL_MISSING with params.gateKey = 'handover'. */
  assertReady(tx: Tx, input: { projectId: Uuid; asOf: IsoDate }): Promise<void>;
}
```

`HandoverGate` is `StageGate` for the `handover` gate. It is a separate port so that quality depends on a stable, narrow name and not on the gate vocabulary. The handover gate also includes the `completion_request` items that are still not met, because an inspection can fail after the application: the `handover` entries list those through `dependsOn`, so the rule data, not the code, decides.

**The caller's contract.** The quality use case that requests a taking-over certificate:

1. runs its own checks first, in a fixed order (an unreleased hold point, an open critical snag), each with its own code;
2. then calls `handoverGate.assertReady`;
3. never joins the approvals tables, never copies a requirement, never stores a certificate number of its own;
4. exposes `GET /v1/projects/{projectId}/toc-readiness`, which returns its own two checks and embeds `handoverGate.evaluate(...)` for the rest.

This design also exposes `GET /v1/projects/{projectId}/handover-readiness` for the owner's dashboard, which reads the same port.

### 5.3 Other ports provided

| Port | Contract | Caller |
| --- | --- | --- |
| `AuthorityClearance.forPour(tx, { projectId, wbsNodeId, locationNodeId, at })` | Returns `{ state: 'clear' \| 'expired' \| 'none', validUntil?: IsoInstant, windowId?: Uuid }`. `none` also when no clock rule exists for the jurisdiction | Quality, when a pour request is created. It warns, or refuses with `CASTING_WINDOW_NOT_OPEN` when the project setting is `block` |
| `ConstraintProvider.forActivity(ref, window)` (P-04) | This module registers a provider. Returns an expired casting window with no cast, a mandatory requirement of the activity's stage that is not met, and a failed inspection of the location | Spec 03 look-ahead |
| `AuthorityApprovedSet.forDiscipline(tx, { projectId, disciplineId, asOf })` | Read port. Returns the **governing approved set**: the `current` `authority_approved_set_items` of requirements of kind `approval` or `permit` that are `met`, each with `documentVersionId`, `drawingId?`, `authorityReference`, `stampDate` and the requirement key. Empty when none | Document control (PR #69): the review screen shows the governing set beside the submitted drawing |
| `AgendaSourceProvider.items` (P-06) | Inspections in the next 14 days, open comment actions and expiring requirements | Spec 03 meetings |

### 5.4 `ApprovalRevision` (provided, called by variations)

```ts
interface ApprovalRevision {
  /** Idempotent on (sourceKind, sourceId, requirementId). */
  raise(tx: Tx, input: {
    projectId: Uuid;
    sourceKind: 'deviation' | 'design_change' | 'authority_comment';
    sourceId: Uuid;
    requirementIds?: Uuid[];   // default: every `met` requirement of kind approval or permit at stages DS and BC
    dueOn?: IsoDate;
  }): Promise<{ revisionRequestIds: Uuid[] }>;
}
```

The default of `requirementIds` is derived from the approved set of `AuthorityApprovedSet`: the requirements whose current items cover the changed drawing. The deviation register of PR #83 (rule R-DEV-3) calls it when an accepted deviation departs from an authority-approved drawing. It passes no amount.

### 5.5 Ports required

| Port | From | Use |
| --- | --- | --- |
| `Blockers` (`raise`, `canView`) | Blocker design | The offered blocker on a failed visit, or on a requested visit that is not held by its needed date. Payload: `sourceKind: 'inspection'`, `sourceRefType: 'authority_inspection'`, `sourceRefId` the visit id, `reasonCategory` `inspection_pending` (visit not held or failed) or `permit_or_noc` (a missing approval), `blockedOrgId` the party that cannot proceed, `blockingOrgId` the authority's record-only participant, and `proxyOrgId` the main contractor, as the blocker register requires for a record-only blocking party (section 2.2 of that design). No amount |
| `ParticipantDirectory` | Platform | `orgsByPartyType`, `subcontractorsOnSite` |
| `Permits` | Design 02 | `statusFor(permitId)`, `createFromRequirement`, and the event E-16 |
| `Quality.requestExists(kind, id)` | Quality | Validates `linked_request_id` without a join |
| `NumberingService.allocateNumber` | Platform | Every `ref` (R8) |
| `Rules`, `Calendar` (P-12) | Platform | The only code that reads a rule or adds time |
| `ExpiryWatchtower` | Staff-documents design | Section 2.8 |
| ADR-0014 engine, ADR-0015 planner, ADR-0007 attachments, ADR-0017 document jobs, U-14 signatures | Platform | As named |

## 6. API

### 6.1 Conventions

All routes sit under `/v1/projects/{projectId}` (R5). JSON is camelCase (R1). A versioned write sends `If-Match` with the `ETag` of the last read, responses carry `rowVersion` and an `ETag`, and a mismatch is `409 STALE_VERSION` (R2, conventions section 5). Every `POST` that creates or runs a command takes an `Idempotency-Key` through the one platform store (R6). Lists use cursor pagination and the filters named below. A path id that is missing or hidden is `404 NOT_FOUND`, a body id is `422 REFERENCE_INVALID`, an authorisation failure is `403 FORBIDDEN`, a schema failure is `400 VALIDATION_FAILED` (R3, R4). The commands use the `:verb` suffix as design 02 does.

### 6.2 Routes

| Route | Permission | Notes |
| --- | --- | --- |
| `GET /authority-requirements` | `noc:view` | Filters `stage`, `gate`, `state`, `obtainedByOrgId`, `kind`. Returns the computed state and the evidence summary |
| `GET /authority-requirements/{requirementId}` | `noc:view` | With documents, linked permit, inspection chain and soil link |
| `PATCH /authority-requirements/{requirementId}` | `noc:edit` | `If-Match`. `obtainedByOrgId` with `obtainedByReason`, or `applicability` with `applicabilityReason`. `422 OBTAINED_BY_NOT_ALLOWED` |
| `POST /authority-requirements:refresh` | `project:edit` | Idempotent. Returns the counts added, withdrawn and flagged. Rate-limited |
| `POST /authority-requirements/{requirementId}/documents` | `noc:create` | `referenceNo`, `issueDate`, `expiryDate` or `noExpiryReason`, `documentVersionId`. `422 UPLOADER_NOT_RESPONSIBLE_PARTY`, `422 DUPLICATE_AUTHORITY_REFERENCE`, `422 REQUIREMENT_DEPENDENCY_UNMET`, `422 REFERENCE_INVALID` for a hidden document |
| `GET /authority-requirements/{requirementId}/documents` | `noc:view` | |
| `POST /authority-requirements/{requirementId}:accept` | `noc:accept` (request) | `If-Match` |
| `POST /authority-requirements/{requirementId}:request-waiver` | `noc:edit` | Starts the engine instance. Body `reason` |
| `POST /authority-requirements/{requirementId}:mark-not-applicable` | `noc:close` | Conditional entries only. `reason` |
| `GET /authority-requirements/{requirementId}/revision-requests`, `PATCH /authority-revision-requests/{revisionRequestId}` | `noc:view`, `noc:edit` | |
| `GET /authority-approved-sets?disciplineId=` | `noc:view` | The governing set of the port. Used by the review screen |
| `GET /stage-gates`, `GET /stage-gates/{gateKey}` | `noc:view` | The result of section 5.1. `gateKey` outside the four is `404` |
| `GET /handover-readiness` | `noc:view` | The `HandoverGate.evaluate` result |
| `POST /authority-inspections` | `authority_inspection:create` | `Idempotency-Key`. Body as section 2.6.1. `initiator` decides the initial status |
| `GET /authority-inspections`, `GET /authority-inspections/{inspectionId}` | `authority_inspection:view` | Filters `status`, `authorityKey`, `inspectionType`, `from`, `to`, `locationNodeId`, `requirementId`, `hasOpenActions`. The detail returns attendees, actions, penalties (without amounts), the chain and the casting window |
| `PATCH /authority-inspections/{inspectionId}` | `authority_inspection:edit` | `If-Match`. Host only, until a result is recorded. `422 AUTHORITY_INSPECTION_CLOSED_FOR_EDIT` afterwards |
| `POST /authority-inspections/{inspectionId}:schedule`, `:mark-held`, `:cancel` | `authority_inspection:edit` | `If-Match`. `:cancel` needs `reason` |
| `POST /authority-inspections/{inspectionId}:record-result` | `authority_inspection:record_result` | `If-Match`, `Idempotency-Key`. Body `result`, `authorityReference`, `reportDocumentVersionId`, `actions[]`. `422 AUTHORITY_REPORT_REQUIRED` |
| `POST /authority-inspections/{inspectionId}:request-reinspection` | `authority_inspection:create` | `422 REINSPECTION_NOT_ALLOWED`. Returns the new inspection |
| `POST /authority-inspections/{inspectionId}/comments`, `GET .../comments`, `POST .../comments/{commentId}:convert-to-action` | `authority_inspection:view` to read; `authority_inspection:comment` to post; `authority_inspection:record_result` for the conversion | Reading is open to every project member. Posting is for consultant-class, developer-class and the visit host's project roles (`403 FORBIDDEN` for any other contractor-class user). Only the visit host converts |
| `POST /authority-inspections/{inspectionId}/attendees` | `authority_inspection:edit` | |
| `POST /authority-inspections/{inspectionId}/actions`, `PATCH /authority-inspection-actions/{actionId}` | `authority_inspection:record_result`, `authority_inspection:action_done` | |
| `POST /authority-inspection-actions/{actionId}:mark-done`, `:close` | `authority_inspection:action_done`, `authority_inspection:close_action` | `403 FORBIDDEN` when the closer is the one who marked it done |
| `POST /authority-inspections/{inspectionId}/penalties`, `GET .../penalties` | `authority_inspection:record_result`, `authority_inspection:view` | Never returns an amount |
| `PUT /authority-penalties/{penaltyId}/amount`, `GET /authority-penalties/{penaltyId}/amount` | `authority_inspection:record_result` to write, `authority_inspection:view` to read, plus a grant | GRT. A caller without a grant, the consultant included, gets `404` |
| `PUT`, `GET /authority-inspections/{inspectionId}/charges` | `noc:view_fee` + `noc:edit` | PRV fees. A caller who is not the payer gets `404` |
| `GET /casting-windows`, `POST /casting-windows/{windowId}:record-cast` | `authority_inspection:view`, `authority_inspection:edit` | `castOn` after `validUntil` is recorded with `castAfterWindow: true` and is not refused |
| `POST /soil-investigations`, `GET`, `GET /{soilInvestigationId}`, `PATCH` | `soil_investigation:*` | `If-Match` on `PATCH` |
| `POST /soil-investigations/{soilInvestigationId}:record-witness`, `:issue-report`, `:supersede`, `POST .../links` | `soil_investigation:witness`, `soil_investigation:edit` | The three 422 codes of section 2.7 |
| `POST /site-certified-items`, `GET`, `GET /{itemId}`, `POST /site-certified-items/{itemId}/certificates`, `:record-alteration` | `site_certified_item:*` | `422 CERTIFICATE_INTERVAL_EXCEEDED` |
| `POST /periodic-inspection-reports`, `GET`, `GET /{reportId}` | `periodic_report:*` | `422 PERIODIC_REPORT_PERIOD_OVERLAP` |
| `GET /statutory-clocks` | `noc:view` | Filters `state`, `clockKey`, `subjectKind` |
| `GET /site-reviewing-file`, `POST /site-reviewing-file:export` | `noc:view`, `report:export` | The export is a job: `202 Accepted` with a job resource (conventions section 8.2) |

**Gate errors on the routes of other modules.** The routes that call `assertOpen` (a permit `:submit` in design 02, the stage command in spec 01, the taking-over request in quality) return `422 MANDATORY_APPROVAL_MISSING`. Their OpenAPI entries declare it.

## 7. Events

All events go through the outbox (ADR-0013), carry identifiers and small enumerations only, and never an amount, a free-text comment or a CON id (R7). Names are proposals for the integration map (section 13.4).

### 7.1 Published

| Event (proposed) | When | Payload | Consumers |
| --- | --- | --- | --- |
| `authority_requirement.state_changed.v1` | A requirement's computed state changes | `requirementId`, `requirementKey`, `state`, `gate`, `stage`, `obtainedByOrgId` | Dashboards (owner and consultant), spec 03 constraints through the provider |
| `stage_gate.state_changed.v1` | `stage_gate_status.state` changes | `gate`, `state`, counts | Dashboards, notifications to the host |
| `authority_inspection.scheduled.v1` | Scheduled | `inspectionId`, `authorityKey`, `inspectionType`, `scheduledStart`, `locationNodeId`, `hostOrgId` | Notifications to the project, spec 03 agenda (P-06) |
| `authority_inspection.result_recorded.v1` | A result is recorded | `inspectionId`, `inspectionType`, `result`, `locationNodeId`, `wbsNodeId`, `chainRootId`, `attemptNo`, `openActionCount` | Dashboards, quality (offer an NCR), spec 03 daily log |
| `casting_window.changed.v1` | Opened, cast, expired or superseded | `windowId`, `wbsNodeId`, `status`, `validUntil` | Spec 03 constraints, quality |
| `authority_penalty.recorded.v1` | A penalty is recorded | `penaltyId`, `kind`, `issuedToOrgId`, `effectFrom?`, `effectTo?`, `amountRecorded` | Progress report design (delay evidence, cause `authority`), spec 05 (R2 back-charge). **No amount** |
| `soil_investigation.report_issued.v1` | Report issued | `soilInvestigationId`, `reportDate` | Design approvals, structural design |
| `statutory_clock.lapsed.v1` | A clock lapses | `clockKey`, `subjectKind`, `subjectId`, `dueAt` | Notifications, dashboards |
| `site_item_certificate.status_changed.v1` | The watchtower reports a change | `itemId`, `category`, `status`, `validTo` | Spec 04 permit-to-work check (R2) |
| `work_item.upserted.v1`, `work_item.closed.v1` (E-03) | An action, a revision request or an unassigned requirement appears or closes | The E-03 payload | My Work |

### 7.2 Consumed

| Event | From | Use |
| --- | --- | --- |
| E-06 `rule_pack.published.v1` | Rules | Re-run the generator for the key families; invalidate caches |
| E-07 `participant.status_changed.v1` | Platform | Resolve or unassign `obtained_by_org_id` |
| E-16 `permit.status_changed.v1` | Design 02 | Recompute requirements of kind `permit`; start the no-start, halt and periodic-report clocks |
| `permit.submission_outcome_recorded.v1` (request to design 02) | Design 02 | Start `resubmission_dewa_noc` when an outcome is `comments` |
| `project.stage_changed.v1` (request to spec 01) | Platform | Mark the no-start clocks `met` on `construction`; cancel the periodic clock on completion |
| `incident.reported.v1` (request to spec 04, R-36) | Quality | Start `accident_written_report` |
| `deviation.accepted.v1` (PR #83, E-31 family) | Variations | None directly: variations call the port of section 5.4 |
| `document.ready.v1` (E-04) | Documents | Mark an upload usable |

## 8. Problem codes

Added to `packages/contracts` in the same change as the module, each with a status, an English and an Arabic title and a test (conventions section 6.2). None is reused for another condition. There is no `POLICY_DENIED`, no `CONFLICT`, no `INVALID_STATE_TRANSITION`.

| Code | Status | Rule | `params` |
| --- | --- | --- | --- |
| `MANDATORY_APPROVAL_MISSING` | 422 | A gate has a mandatory item that is missing, expired, unanswered, unassigned, awaiting acceptance, failed, in need of re-approval or with open comment actions | `gateKey`, `missingCount`, `expiredCount`, `openActionCount`, `unansweredCount`, `unassignedCount`, `items[]` (at most 20: `requirementKey`, `state`) |
| `AUTHORITY_PENALTY_RESCINDED` | 422 | A rescinded penalty does not change again | |
| `UPLOADER_NOT_RESPONSIBLE_PARTY` | 422 | The caller is not the obtainer, the host or the main contractor (an unrelated party) | `requirementKey` |
| `OBTAINED_BY_NOT_ALLOWED` | 422 | The organisation's party type is not in the entry's `allowed` list | `allowedPartyTypes[]` |
| `DUPLICATE_AUTHORITY_REFERENCE` | 422 | The authority reference is already filed | none |
| `REQUIREMENT_DEPENDENCY_UNMET` | 422 | A `dependsOn` requirement is not met | `dependsOn[]` |
| `AUTHORITY_REPORT_REQUIRED` | 422 | A result other than `not_held` has no report file | none |
| `AUTHORITY_ACTIONS_OPEN` | 422 | A new chain for the same type and location while comment actions of an existing chain are open (section 2.6.3) | `openCount`, `chainRootId` |
| `REINSPECTION_NOT_ALLOWED` | 422 | The original result is not `failed`, `passed_with_comments` or `violation_recorded` | none |
| `AUTHORITY_INSPECTION_CLOSED_FOR_EDIT` | 422 | An edit after a result is recorded | none |
| `CASTING_WINDOW_NOT_OPEN` | 422 | The project setting is `block` and the answer is `expired` or `none`. Returned by the quality use case that calls `AuthorityClearance` | `validUntil?` |
| `SOIL_LAB_ACCREDITATION_INVALID` | 422 | The laboratory accreditation fails the entry | `accreditationBodies[]` |
| `SOIL_WITNESS_REQUIRED` | 422 | The witnessing, the witness organisation or its signature is missing | none |
| `SOIL_ENGINEER_LICENCE_REQUIRED` | 422 | The geotechnical engineer's licence number is missing | none |
| `CERTIFICATE_INTERVAL_EXCEEDED` | 422 | `valid_to` is later than the rule's interval allows | `maxMonths` |
| `PERIODIC_REPORT_PERIOD_OVERLAP` | 422 | A periodic report's period overlaps a filed one | none |

A body reference that is missing or hidden is `422 REFERENCE_INVALID`. A closer who also marked the action done is `403 FORBIDDEN`. Rule-library errors (`RULE_NOT_FOUND`, `RULE_PACK_UNVERIFIED`) never reach a client: the generator treats them as "no entry" and sets `coverage`.

## 9. Cross-cutting

### 9.1 Attachments (L-016, ADR-0007)

Every file is an attachment link with a role: `authority_certificate`, `authority_report`, `authority_notice`, `authority_receipt` (a fee receipt, sensitivity S2, owner organisation only), `soil_report`, `soil_borehole_plan`, `site_item_certificate`, `periodic_inspection_report`. The files of WSH rows have no `commercialScope` and so can never be CON. A receipt is PRV with the paying organisation as owner. Files are scanned before they are usable (E-04).

### 9.2 Audit (R-37)

Identifiers and hashes only: record id and type, from and to state, actor, organisation, request id, `row_version`, `file_sha256`, pin. Action names: `authority_requirement.generated`, `.obtainer_changed`, `.applicability_answered`, `.waiver_requested`, `.waived`, `.accepted`, `authority_document.uploaded`, `authority_inspection.requested`, `.scheduled`, `.held`, `.result_recorded`, `.cancelled`, `authority_inspection_action.done`, `.closed`, `authority_penalty.recorded`, `authority_charge.recorded`, `casting_window.cast_recorded`, `soil_investigation.issued`, `site_item_certificate.added`, `periodic_report.filed`, `stage_gate.refused`. A refused gate command writes `stage_gate.refused` with the gate and the counts. Comment text, an amount and an authority reference never enter an audit event.

### 9.3 My Work and notifications

Registered through `registerNotificationType` (ADR-0015) and never sent directly. Types: a requirement assigned or unassigned (mandatory), a document expiring at the offsets of spec 02 R-9, an inspection scheduled or rescheduled (to the project), a result recorded (to the project, owner included, L-045), a comment action assigned, due and overdue (mandatory), a casting window expiring and expired, a statutory clock lapsing, a gate state change (to the host), a waiver requested and decided, a revision request opened. None is `commercial: true`: nothing in a notification body carries an amount or a CON id. A penalty notification says that a penalty was recorded against an organisation, never how much. Bodies carry titles and references. Bilingual templates per the recipient's locale.

### 9.4 Search (ADR-0016)

Indexed: `ref`, the authority reference, `reference_no`, `title`, `inspection_type`, `authority_key`, the comment text of actions. Never indexed: a fine amount (GRT), a charge (PRV) and the free text of a penalty. The candidate function reads WSH rows only, so the CON exclusion of the ADR-0016 ruling holds with no special case.

### 9.5 Security notes

- **No authority login** anywhere. An authority is a record-only participant (L-040). No endpoint accepts an authority identity.
- **IDOR.** Composite foreign keys keep a child inside its tenant and project. A hidden id in a path is `404`. A PRV row is hidden from another organisation by the restrictive policy and by an application check, and a unique violation on a PRV table cannot reveal a value because the index starts with `tenant_id` and `owner_org_id`.
- **Personal data.** No authority inspector's name and no geotechnical engineer's name is stored. Attendee rows hold organisations, role labels and, for our side, existing user ids.
- **Rule-pack tampering.** A pack is a reviewed migration with a source and a pin. The production guard refuses unverified packs. A tenant cannot lower a statutory entry (section 2.4).
- **Abuse.** `:refresh` is rate-limited. A document upload checks the obtainer before it reads the file.
- **Free text** is validated by the no-price rule and stored as text, escaped at render.
- **Evidence integrity.** A document, a result and a report are never edited. A correction supersedes (a document) or is the subject of a future void command (question T-7).

### 9.6 Frontend and accessibility (R1, responsive web)

A register board grouped by gate with the computed state, a "who must act" column and an unassigned banner. An inspection calendar and list. A mobile-friendly record screen with camera capture of the authority's report. A banner for coverage `partial` or `none` and for a `template_pending` profile. Bilingual, RTL layout, touch targets of at least 44 px, no state shown by colour alone.

## 10. Acceptance criteria

Each criterion is a test in the slice that ships it (section 12). IDs are `AC-AA-n`.

### 10.1 Requirements, obtainers and documents

- **AC-AA-1** Given a Dubai residential project with a verified pack and attributes set, when the generator runs, then one requirement row exists per `required` entry, design-stage rows name the lead consultant's organisation as obtainer and construction-stage rows name the main contractor's, and running the generator again changes nothing.
- **AC-AA-2** Given two consultants on the project and an entry whose default is `lead_consultant`, when the generator runs, then `obtained_by_org_id` is null, the item shows "unassigned", the gate counts it in `unassignedCount`, and the host can assign one of the two.
- **AC-AA-3** Given a design-stage approval obtained by the lead consultant, when the lead consultant or the main contractor's PRO uploads it, it is accepted and the board still shows the lead consultant as the obtainer. When a user of another contractor-side organisation with a login, unrelated to the requirement, who holds `noc:create`, uploads it, then `422 UPLOADER_NOT_RESPONSIBLE_PARTY`. A user without `noc:create` gets `403 FORBIDDEN`.
- **AC-AA-4** Given a filed authority reference, when another upload uses the same authority and reference, then `422 DUPLICATE_AUTHORITY_REFERENCE`. An upload with no reference number is `400 VALIDATION_FAILED`.
- **AC-AA-5** Given a requirement with `dependsOn` a requirement that is not met, when a document is uploaded, then `422 REQUIREMENT_DEPENDENCY_UNMET`.
- **AC-AA-6** Given a `conditional` item whose attribute is empty on the project, when the generator runs, then the item is `unanswered` and the gate counts it. When the host answers `not_applicable` with a reason, the gate stops counting it.
- **AC-AA-7** Given a later pack version that removes an entry, when the generator runs, then an entry with no evidence is `withdrawn` and an entry with evidence stays with `rule_withdrawn_on` set. Nothing is deleted.
- **AC-AA-8** Given a tenant entry that tries to change a `statutory` entry, when the generator merges, then the statutory values win and the tenant entry is reported as ignored.

### 10.2 Gates

- **AC-AA-9** Given a missing mandatory design-stage approval, when the PRO submits the building permit, then `422 MANDATORY_APPROVAL_MISSING` with `gateKey = permit_application`, the counts and at most 20 items. After the approval is uploaded, the same command succeeds.
- **AC-AA-10** Given a current document whose `expiry_date` is before the evaluation day, when `site_start` is evaluated, then the item is `expired` and the gate is blocked.
- **AC-AA-11** Given a requirement waived through `02.authority_waiver`, when the gate is evaluated, then the item is `waived` and counts as met, the owner's list shows it, and the requester cannot approve it (`403 FORBIDDEN`).
- **AC-AA-12** Given a jurisdiction with no verified pack, when a gate is evaluated, then it evaluates only the rows that exist (tenant rows included), reports `coverage = none` and the banner is shown. A tenant row marked `required` still blocks.
- **AC-AA-13** Given the production context, when a pack with any unverified source is read, then it is refused (`RULE_PACK_UNVERIFIED`) and the candidate rows do not appear. In the demo context they appear with an "unverified" badge.
- **AC-AA-41** Given a met building permit with a stamped drawing set for the structural discipline, when document control asks `AuthorityApprovedSet.forDiscipline` for structure, then the stamped items are returned with authority reference and stamp date, a superseded item is not, and a discipline with no set returns an empty list.
- **AC-AA-14** Given an open revision request on an approval, when `permit_application` is evaluated, then the approval is `reapproval_needed` and the gate is blocked. Raising the same request twice creates one row.

### 10.3 Authority inspections

- **AC-AA-15** Given a visit for a subcontractor's package, when the main contractor creates it and names the subcontractor, then the main contractor is the visit host (L-061). When the consultant tries to create one, `403 FORBIDDEN`. Every project member sees the visit, the report and the comments, the owner included. A user of another project gets `404`.
- **AC-AA-43** Given a visit and a contractor-class user whose organisation is not that visit's visit host (and who holds no consultant-class, developer-class or visit-host project role), when the user posts a comment on the visit, then `403 FORBIDDEN`, and the same user can still read the comments.
- **AC-AA-42** Given a consultant and a developer user, when each posts a comment on a visit, then both are stored with author organisation and user, every project member sees them, a price in the text is refused, and an outsider gets `404`. When the visit host converts the consultant's comment, an action with an owner and due date exists and the comment holds `convertedActionId`. A user who is not the visit host cannot convert (`403 FORBIDDEN`).
- **AC-AA-44** Given a booking with a window and no exact time, then it is accepted, and the three parties are notified at booking, when the window opens and 3 days before its end (default setting). A booking with neither is refused.
- **AC-AA-45** Given a held visit with no report, then it shows as an overdue item until the report is attached.
- **AC-AA-16** Given a result `passed`, `passed_with_comments`, `failed` or `violation_recorded` with no report, when the visit host records it, then `422 AUTHORITY_REPORT_REQUIRED`. A `not_held` result with a reason and no report is accepted.
- **AC-AA-17** Given `passed_with_comments` with two comments, when the result is recorded, then two actions exist with owners and due dates, the requirement is `open_actions`, a new chain for the same type and location is `422 AUTHORITY_ACTIONS_OPEN`, and a re-inspection linked to the chain is accepted (spec 04 R-51 pattern).
- **AC-AA-18** Given an action marked done by user A, when user A tries to close it, then `403 FORBIDDEN`. When another visit host user closes it and all actions of the chain are closed, the requirement becomes `met`.
- **AC-AA-19** Given a result `failed`, then no casting window exists, the screen offers a re-inspection, an NCR and a blocker, and none is created until the visit host chooses.
- **AC-AA-20** Given a re-inspection request from a `passed` visit, then `422 REINSPECTION_NOT_ALLOWED`. From a `failed` visit it creates a row with `attempt_no + 1` and the same `chain_root_id`.

### 10.4 Casting windows and clocks

- **AC-AA-21** Given a passed structural inspection and a 7-day clock entry (PARTIAL, so resolvable only in the non-production context until verified on an official DDA page; in production no window is created), when the result is recorded, then a window is created with `valid_until` computed through P-12 and stored with its pin. A test at the UAE midnight boundary and at the end of the seventh day fixes the inclusive or exclusive reading, and a mutation of the rule's day count or of the time zone fails it.
- **AC-AA-22** Given the alert job runs twice at the same hour, then exactly one notification per offset is sent.
- **AC-AA-23** Given a pour recorded after `valid_until`, then it is recorded with `castAfterWindow = true`, the consultant is notified and nothing is refused.
- **AC-AA-24** Given `casting_window_enforcement = block` and no open window, when quality creates a pour request, then `422 CASTING_WINDOW_NOT_OPEN`. With `warn` it succeeds and carries a warning.
- **AC-AA-25** Given a jurisdiction with no `authority.clock.casting_window` entry, when a structural inspection passes, then no window is created and no error is raised.
- **AC-AA-26** Given the four candidate clocks of section 2.9 (`permit_cancellation_no_start`, `permit_cancellation_halt`, `event_report_no_start`, `event_report_halt`), then none resolves in production. A lapsed clock never cancels a permit, closes a gate or refuses a command.

### 10.5 Penalties and money

- **AC-AA-27** Given a violation notice with a recorded fine, when the project's client reads the penalty, then it sees the kind, date, cause, authority, party responsible and amount. When the consultant reads it, then it sees the same without the amount, and `GET .../amount` is `404`. A fee that is not a fine stays readable by its payer only.
- **AC-AA-28** Given the penalty event, the notification, the search index and the audit event, then none contains an amount.
- **AC-AA-29** Given a migration that adds a `*_minor` or `currency` column to a WSH table of this module, then the fitness test fails the build. `authority_charges` (PRV) and `authority_penalty_amounts` (GRT) are on the money allow-list with their reasons.

### 10.6 Soil, certificates and the circulars

- **AC-AA-30** Given an entry that requires EIAC accreditation, a witness and an engineer licence, when the consultant issues the report with any one missing, then the matching 422 code is returned. With all present the investigation is `report_issued` and the soil requirement is met.
- **AC-AA-31** Given a jurisdiction with no soil entry, when the report is issued, then it is accepted without the checks.
- **AC-AA-32** Given a crane certificate whose `valid_to` is 14 months after `issued_on` and a 12-month entry, then `422 CERTIFICATE_INTERVAL_EXCEEDED`. Recording an alteration voids the certificate and unregisters its watch.
- **AC-AA-33** Given two periodic reports with overlapping periods, then `422 PERIODIC_REPORT_PERIOD_OVERLAP`. Filing a report starts the next 14-day clock. A lapse notifies the consultant's resident engineer, the consultant's lead and the host, and blocks nothing.
- **AC-AA-34** Given the 11-3-1 checklist, then `GET /site-reviewing-file` lists twelve items with their states and the export job produces an index with no amount and no merged files.

### 10.7 Handover

- **AC-AA-35** Given a taking-over request with hold points released and no critical snag, when the building completion certificate, the civil defence certificate or any utility connection is missing, then `422 MANDATORY_APPROVAL_MISSING` with `gateKey = handover`. When all are recorded, the request passes the authority check.
- **AC-AA-36** Given the request fails on an unreleased hold point and on a missing certificate, then quality's own code is returned first (fixed order), and `GET /toc-readiness` lists both.
- **AC-AA-37** Given a failed civil defence inspection after the completion application, then the `handover` gate is blocked again because the entry lists the `completion_request` item through `dependsOn`.

### 10.8 Cross-cutting

- **AC-AA-38** Given any route of this module, then a generated policy test covers an outsider (`404`), a member without the permission (`403`), a member with it (`2xx`), and a stale `If-Match` (`409 STALE_VERSION`).
- **AC-AA-39** Given any text field of a WSH row, then a price in it is refused by the no-price rule.
- **AC-AA-40** Given any endpoint, then no authority identity can authenticate or be assigned an action.

## 11. Demo seed: a Dubai G+10 with a full approval trail

The demo profile (`DEPLOYMENT_PROFILE=demo`, ADR-0012) loads synthetic data only (L-041, `docs/design/demo-seed/README.md`). The existing demo project, Larkspur Heights Tower, is a G+22 (question T-8 asks whether to add this as a second sandbox project or to re-shape that one). This section specifies the **authority trail** that any Dubai demo project carries, here shown for a G+10.

**The synthetic rule pack.** The demo context resolves a demo pack, `ae-demo-authority-requirements` (jurisdiction `emirate:dubai`, flagged synthetic and unverified, never loaded in production). It uses the shape of section 2.3 with **generic authority names** and no real form numbers, because the seed's deny list forbids real authority names. It mirrors the structure of the real Dubai register so the demo shows the real behaviour. The real packs are not used in the demo.

**The project.** "Saffron Court Residences", a fictional residential G+10 in Dubai, attributes `projectType = residential`, `buildingClass = non_villa`, `storeysAboveGround = 11`, `basementLevels = 1`. The persona set of the existing seed applies (developer, PMC, lead consultant, supervision consultant, main contractor, and three record-only subcontractors with no persona: fire-fighting, MEP and ceilings).

**The proposed seed file.** `docs/design/demo-seed/06-authority-trail.yaml`, in the same small YAML subset, with `*_day` offsets from the clone day. It is **not added in this PR**: `scripts/check_demo_seed.py` and `seed.schema.json` would need to accept it. That change belongs to the demo dataset session (PR #95). Its content:

| Group | Requirement (generic names) | Obtained by | State on clone day | Detail |
| --- | --- | --- | --- | --- |
| Design | Plot documents | developer | met | issued day -480 |
| Design | Appointment letter | developer | met | day -470 |
| Design | Soil investigation report | lead consultant | met | `SOI-1`: fictional laboratory, accreditation valid, witnessed day -455 by the consultant, report day -450 |
| Design | Preliminary design approval | lead consultant | met | day -430, validity 12 months |
| Design | Final design approval | lead consultant | met | day -400, `dependsOn` the previous |
| Design | Fire and life safety design approval | lead consultant | met | day -395 |
| Design | Power and water NOC | lead consultant | met | day -390 |
| Design | Telecom NOC, sewerage confirmation | lead consultant | met | day -388, -386 |
| Design | Roads approval | lead consultant | `waived` | waiver reason "no work in the right of way", approved by the developer's representative (shows `02.authority_waiver`) |
| Design | Aviation NOC | lead consultant | `not_applicable` | answer to a conditional item, reason "below the stated height threshold" |
| Before construction | Building permit | main contractor | met | permit active, issued day -380 |
| Before construction | Shoring permit | main contractor | met | issued day -378, validity 48 months |
| Before construction | Contractor licence and insurance | main contractor | met | |
| Before construction | Safety plan approval | main contractor | met | accepted by the consultant, day -372 |
| Before construction | Adjacent-building survey | main contractor | met | day -376 |
| Before construction | Night work permit | main contractor | met | document with expiry day +5 (shows the expiry alert) |
| Construction | Tower crane certificate | main contractor | met | `SCI-1`, issued day -60, valid to day +120, watch registered |
| Completion | Civil defence installation inspection | main contractor, for the fire-fighting subcontractor | `failed` | `AIN-2` below |
| Completion | Structural completion approval | main contractor | missing | |
| Completion | Consultant compliance certificate | lead consultant | missing | |
| Handover | Building completion certificate | main contractor | missing | |
| Handover | Civil defence completion certificate | main contractor | missing | |
| Handover | Final survey certificate | main contractor | missing | |
| Handover | Utility connections: electricity, water | main contractor | met (2 of 4) | documents day -3 |
| Handover | Utility connections: sewerage, telecom | main contractor | missing | |

**The two authority inspections.**

| Ref | Authority (generic) | Type and place | Timeline | Result | Detail |
| --- | --- | --- | --- | --- | --- |
| `AIN-1` | Building control authority | Structural inspection before a pour, level 8 slab | Requested day -4 by the main contractor, scheduled and held day -2 | `passed` day -2, report uploaded | An open casting window to day +5 (7 calendar days), alert 48 hours before. Contractor and consultant engineers listed as attendees |
| `AIN-2` | Civil defence authority | Fire-fighting systems installation inspection, levels 1 to 5 | Requested day -6, held day -4, visit host is the main contractor, for the fire-fighting subcontractor | `failed` day -4, report uploaded, three comments | Action 1 (assigned to the main contractor, for the fire subcontractor) done day -2, waiting for a second user to close it. Action 2 (same) open, due day +3. Action 3 (main contractor) open and overdue since day -1, escalated. A violation notice `APN-1` issued to the subcontractor, amount recorded (invented) in `authority_penalty_amounts`. A re-inspection is **not** seeded: the demo script creates it live |

**What a visitor sees.** The developer's persona sees both inspections, their reports and comments, the gate board (`permit_application` and `site_start` open, `completion_request` blocked by the failed inspection and two missing items, `handover` blocked by five items), the waived roads approval, and `APN-1` with its cause, party responsible and amount. The developer's and the main contractor's personas also see the amount of a fine (L-061). The consultant's persona sees the penalty without the amount. The main contractor's PRO sees the requirement board with the unassigned banner cleared and uploads the missing completion items. Dates are offsets, every name is fictional, emails are on `example.com`, and there are no real authority names, form numbers or reference formats.

## 12. Slice plan and tests

A slice is a vertical increment with its own migration (forward-only, expand then contract, with a restore note), tests and flag. Dependencies are stated, and a slice that needs a port that has not landed builds against a fake and says so.

| Slice | Scope | Flag | Tests |
| --- | --- | --- | --- |
| AA-1 Rule data and generator | The key-family schemas (Zod) in `@pm/rules` consumers, the demo pack, the verified and candidate Dubai and Sharjah packs from Appendix A (rows labelled VERIFIED only in the verified pack), `authority_tenant_requirements`, `authority_requirements`, the generator and its job | `authority_register` | Unit: predicate evaluation including the empty attribute case, pack split by confidence. Property: the generator is idempotent. Integration: E-06 and E-07 re-run. AC-AA-1, 2, 7, 8, 12, 13 |
| AA-2 Documents and the upload rule | `authority_documents`, the obtainer rule, reassign, dependency, duplicates | same | Policy test per route. AC-AA-3 to 6 |
| AA-3 Gates and ports | The domain state function, `stage_gate_status`, `StageGate`, `HandoverGate`, the waiver template, revision requests, `ApprovalRevision` | same | A truth table over every state and every input of the state function (at least 60 rows). Mutation checks: drop `expired`, treat `waived` as not met, read the stored row instead of recomputing. AC-AA-9 to 11, 14, 35 to 37 |
| AA-4 Inspections and actions | `authority_inspections`, attendees, actions, the engine template, chain rules | `authority_inspections` | Policy: a consultant cannot create, every member reads, an outsider `404`. State machine: every transition and every refusal. AC-AA-15 to 20 |
| AA-5 Casting windows and clocks | `casting_windows`, `statutory_clocks`, the jobs, `AuthorityClearance`, the P-04 provider | `authority_clocks` | Date arithmetic at the UAE midnight and a DST-free zone, double run of the job, no entry means no window. AC-AA-21 to 26 |
| AA-6 Penalties and charges | `authority_penalties`, `authority_penalty_amounts` (GRT), `authority_charges` (PRV), the events without amounts | `authority_penalties` | RLS tests as a non-payer and a payer, and as the client, the main contractor and the consultant for a fine amount, the money fitness test, an assertion that no event, notification, index entry or audit event contains an amount. AC-AA-27 to 29 |
| AA-7 Soil | `soil_investigations`, links, the three checks | `authority_soil` | AC-AA-30, 31 |
| AA-8 Certified items, periodic reports, site file | The two registers, the watchtower port (a fake until the staff-documents design lands), `periodic_inspection_reports`, the checklist and its export job | `authority_site_records` | AC-AA-32 to 34 |
| AA-9 Seed and web | The seed file, the register board, the inspection calendar and the readiness screens | none | End-to-end in the demo profile: the visitor script of section 11 |

Order: AA-1, AA-2, AA-3 first (they unblock design 02's submit guard and the stage command), then AA-4 and AA-5 in parallel, then AA-6, AA-7 and AA-8, then AA-9. Tests that need Testcontainers run in CI only. Every slice runs the generated route policy tests and the table fitness tests (class, RLS, composite foreign keys, no money in WSH, no `OR`).

## 13. Changes and requests in other documents

These are requests. This design edits none of them. Spec 01 owns the catalogue. The leader decides each one.

### 13.1 Design 02, document control (PR #69)

1. **Hand over the register.** Move `authority_requirements`, `authority_documents`, section 2.13.4, the routes `GET /authority-requirements` and `POST /authority-requirements/{id}/documents`, the code `UPLOADER_NOT_RESPONSIBLE_PARTY` and the read `AuthorityDocuments.readiness` to this module. Leave a pointer. If the leader keeps the register in #69, this design's tables become additive columns on #69's two tables and everything else stands (question T-1).
2. **Rename the rule key family.** `authority.required_documents.<emirate>` becomes `authority.requirement.<slug>`. The emirate is the jurisdiction of the pack, not part of the key. The entry shape is that of section 2.3, a superset of the shape in 2.13.4.
3. **Permits.** Replace `responsible_org_id` by `obtained_by_org_id` (the organisation that obtains the permit, not always the contractor's PRO). Add a plain `requirement_id` column. The `:submit` command calls `StageGate.assertOpen` for the entry's `submitGuard`. Declare `422 MANDATORY_APPROVAL_MISSING` on it.
4. **Event.** Publish `permit.submission_outcome_recorded.v1` (permit id, cycle, outcome) so that the `resubmission_dewa_noc` clock can start.
5. **Permissions.** Spec 02 §3.2: the lead consultant can create, edit and submit design-stage permits and record their outcome (`noc:create`, `noc:edit`, `noc:submit`, `noc:record_decision`) for the items it obtains, and the main contractor's PRO keeps `noc:create` for any stage as the uploader (L-040). Obtained by is the accountable party and does not limit who uploads (research finding 3, PARTIES "UNVERIFIED").
6. **Fees.** `permit_fees` and `authority_charges` share the PRV pattern and the `noc:view_fee` permission. One note in the registry allow-list.
7. **Governing set.** The review screen calls `AuthorityApprovedSet.forDiscipline` to show the authority-stamped set the submitted drawing is reviewed against (L-045). The "baseline sets" of section 2.13.1 reference these items for stamped drawings and carry no copy.

### 13.2 Quality design (`docs/design/04-quality.md`, PR #82): the exact change

PR #82 follows up the quality design. It must make these changes so that authority inspections have one owner and the handover gate is a port.

1. **Section 1.1.** Delete the row "Authority inspections on site" and the row "Authority certificates and the handover-prerequisite flag". Replace both by one row: "Authority inspections and certificates: owned by `docs/design/authority-approvals-and-inspections.md`. Quality links to a visit by `linked_request_id`".
2. **Section 1.2.** Split the row "TOC, DLC, DLP tickets and the final account". The **taking-over request, certification and acceptance** stay in scope for the handover release (R4) and call the `HandoverGate` port. They no longer wait for owner question l: L-049 closed it. **DLC, DLP tickets and the final account are out of scope** (L-049). Delete section 9.5 (the optional extension "pending question l") or mark it not planned.
3. **Section 2.2.** Remove `authority_inspections` and `authority_inspection_actions` from the WSH list. Keep `external_inspection_records` for laboratory and third-party records.
4. **Section 2.5.** Drop `authority_certificate` from `record_kind`, drop the column `handover_prerequisite` from `external_inspection_records`, drop the attachment role `authority_certificate`, and replace section 2.5.1 (the whole of "Authority inspections (L-045)") by a pointer to this design. The register of mandatory certificates is `authority_requirements`.
5. **Section 3.6.** Delete the authority-inspection transition table. Keep the paragraph about unapproved deviations and the `ncr_deviation_links` table.
6. **Section 4.1 and section 9.3.** Remove the requested template `04.authority_action` and the catalogue request `external_inspection:*`. They move to this design as `04.authority_action` and `authority_inspection:*`.
7. **Section 5.2 and section 6.** Remove the authority routes and events. The S4 slice keeps laboratory and TPI records only.
8. **Add a pour check.** When a pour WIR is created (section 5.2), call `AuthorityClearance.forPour`. With `casting_window_enforcement = block` and an answer of `expired` or `none`, return `422 CASTING_WINDOW_NOT_OPEN`, otherwise add a `warnings[]` entry to the response. Add the code to section 5.3.
9. **Add a validation port.** Provide `Quality.requestExists(kind, id)` in section 6.3, so that a visit can link a WIR or MIR without a join.
10. **Add the taking-over request (R4).** A section "Handover request" that registers the record type and states the use case order of section 5.2 of this design: its own checks first (unreleased hold points, open critical snags), each with its own code, then `HandoverGate.assertReady`. It exposes `GET /toc-readiness`, which embeds `HandoverGate.evaluate`. It stores no certificate number. Spec 04 R-45 gains the third condition (section 13.3).
11. **Section 2.8.** Keep the `criticality` column on snags: a critical snag blocks the request (R-45).
12. **Section 8.** Slice S4 loses the authority parts. A new R4 slice (taking-over request) depends on AA-3 of this design.

### 13.3 Specs 02, 03 and 04

**Spec 02 (document control and approvals).**

- §3.2 action matrix: the consultant rows above (13.1 item 5). The contractor PRO stays the recorder of construction-side outcomes.
- §4.1: `permit` gets `obtained_by_org` and `requirement_id`. New entities `authority_requirement`, `authority_document`, `authority_revision_request`, `stage_gate`.
- §5.1: a note that a permit satisfies a requirement while it is Active or Expiring, and that the submit step is guarded by a gate.
- §6.1: new rules. R-14: a mandatory requirement that is missing, expired or has open comment actions blocks its gate. R-15: the obtainer rule (who may upload). R-16: a waiver needs a reason and a developer-side approval and is always listed.
- §7: replace BP-3.3.1 "Permit stage-gate templates" by the register of Appendix A. New UR rows for the casting window (UR-25, DDA structural inspection, PARTIAL: third-party form only), the DEWA 30-day resubmission (UR-26, PARTIAL), Administrative Resolution 37 of 2021 Art. 57 (UR-27, VERIFIED) and DDA Circular 645 (UR-28, VERIFIED). UR-11 stays UNVERIFIED.
- §12: acceptance criteria AC-AA-1 to 14 apply to permits.

**Spec 03 (planning, progress and meetings).**

- **§7 conflict (flag).** The Dubai Municipality row says the event report applies when no work starts within **six months** of the licence. Local Order 3 of 1999 Art. 9(c), as the fetch tool quoted it, says **three months** for permit cancellation. Mark both statements **UNVERIFIED** in the table until the current text is read, and say that they may be two different obligations. This design carries four separate clocks so that either reading is representable (section 2.9).
- §7.5: the profile `dxb.dm.periodic_inspection` takes its filings from `periodic_inspection_reports` and its cadence from the `periodic_report_interval` clock.
- R-23 and R-11: the `ConstraintProvider` list gains this module's provider (expired casting window, unmet mandatory requirement, failed inspection). The work-start hold flag is read from the `site_start` gate.

**Spec 04 (quality, HSE and handover).**

- **R-45** gains a third condition: the taking-over request is also blocked while the `handover` gate is blocked, meaning the building completion certificate, the civil defence completion certificate or a utility connection is missing, expired or has open comments. The three conditions already in R-45 (hold points, critical snags, missing commissioning certificates) stay.
- §5.2 and §5.8: a pointer that authority inspections are owned by this design and are not WIRs. R-51 applies to them by pattern.
- §6 and §7: the DM Safety Guide intervals (2-15) and the 72-hour accident report (2-4-5) become rule-pack data (the research finding 17 gap).
- §13.1: owner question l is closed by L-049.

### 13.4 Spec 01, catalogue, integration map, glossary

> **Landed in P-CAT.** Every request below was decided in the permission catalogue PR (branch `claude/p3-permission-catalogue`, spec 01 sections 3.3 to 3.4): accepted, accepted with a corrected name, rejected, or left as an open question. The decision table is in that PR's description. Build against the catalogue, not against this list.

**Permission catalogue requests (spec 01 §3.3).**

| Resource | Actions | Proposed holders | Note |
| --- | --- | --- | --- |
| `authority_inspection` | `view`, `comment`, `create`, `edit`, `record_result`, `close_action`, `action_done` | `view` in the §3.3.1 baseline for every project role. `comment` is **not** in the baseline: add it to the consultant and developer templates and to the visit host's project roles. `create`, `edit`, `record_result` for the main contractor's PRO, project manager and QA/QC manager, also for a subcontractor's package. `close_action` for the visit host's project manager. `action_done` by the action owner's organisation (A2) | Replaces the interim `wir:*` use of the quality design |
| `soil_investigation` | `view`, `create`, `edit`, `witness` | `view` baseline. `create`, `edit`, `witness` for the lead and supervision consultant | |
| `site_certified_item` | `view`, `create`, `edit` | `view` baseline. The rest for contractor safety and plant roles | |
| `periodic_report` | `view`, `create`, `edit` | `view` baseline. The rest for the consultant resident engineer | |
| `noc` | add `accept` | Consultant and PMC | For `needsAcceptance` |

**Other spec 01 changes.**

- §6.9: the key families of section 2.3 under "Platform-owned keys".
- §4.1 or §4.6: **project attributes** the generator reads, all set by the host: `jurisdiction` (a canonical id such as `emirate:dubai` or `free_zone:dubai:dda`, the building authority), `projectType` (`residential`, `commercial`, `industrial`, `mixed`), `buildingClass` (`villa`, `non_villa`), `storeysAboveGround`, `basementLevels`, `heightMetres` (nullable), `inMasterCommunity`. A project setting `casting_window_enforcement`.
- §5.5: a project **stage** (`design`, `tender`, `permits`, `construction`, `testing`, `completion`, `handover`) and a command `POST /v1/projects/{projectId}:advance-stage` that calls `StageGate.assertOpen` for `site_start` when the target is `construction`. Event `project.stage_changed.v1`.
- §3.3.1: the baseline includes the four `view` permissions.

**Integration map.** New events (section 7), new ports `StageGate`, `HandoverGate`, `AuthorityClearance` and `ApprovalRevision`, and the consumers of E-06, E-07, E-16. **Glossary:** obtained by, stage gate, requirement (authority), casting window, statutory clock, authority inspection, site reviewing file. **Spec 04** request `incident.reported.v1` if it is not already E-numbered.

## 14. Open questions, unverified facts and deviations

### 14.1 Questions for the owner (business)

| # | Question | Proposal |
| --- | --- | --- |
| O-1 | Should the client see the amount of a fine that an authority issued to a contractor? | **Closed (L-061):** yes. The consultant sees the fine without the amount (section 2.6.4) |
| O-2 | Should an expired casting window stop a new pour request by default? | Warn by default and let each project choose to block, because stopping a pour on a record can disagree with what happened on site |
| O-3 | When an authority visits the consultant's own office or a design review, who records it? | The platform records visits to the site. A design-stage visit is not modelled in R1 |

### 14.2 Questions for the leader (technical)

| # | Question | Proposal |
| --- | --- | --- |
| T-1 | Who owns the requirement register: this module (as written) or design 02? | This module, because gates, inspections and soil evidence meet in it. The cost of the alternative is that #69's two tables gain columns and this module reads them through a port |
| T-2 | A jurisdiction with no verified pack: block, or work with what exists? | Work with what exists and show the coverage banner, because blocking would stop every project in an unseeded emirate. A tenant can still mark its own items required |
| T-3 | The watchtower port of section 2.8 is an assumption about the staff-documents design | Align the names when the branch is pushed. This design needs only `register` and `unregister` and a status event |
| T-4 | Should the DM site reviewing file (11-3-1) gate anything? | Advisory in R1. The research does not say at which Dubai BPS step the file is attached |
| T-5 | Where does the project's building-authority jurisdiction live, and who may change it? | A project attribute set by the host (section 13.4). A change re-runs the generator and withdraws nothing that has evidence |
| T-6 | A dedicated permission for charges? | `noc:view_fee` is reused. A fine is more sensitive than a permit fee, so `authority_charge:view` is preferable once the catalogue allows it |
| T-7 | How is a mistaken inspection result corrected? | A `:void` command with a reason by the visit host's project manager, audited, that reverts the requirement state and supersedes any casting window. Not built here, because it is not specified by the owner |
| T-8 | The demo project is a G+22 today | Add a second, G+10 sandbox project, or re-shape the existing one. The authority trail of section 11 works for either |
| T-9 | The cast date | `cast_on` is entered by the contractor. When quality's pour record exists, take it from there (event request to quality) |

### 14.3 Unverified facts that this design depends on

| Fact | Where it matters | How to check |
| --- | --- | --- |
| Six months against three months with no work started (section 2.9) | Four clocks stay in the candidate pack | Current text of Local Order 3 of 1999 on `dlp.dubai.gov.ae` and the circular 11-6-1 text on the DM media host, in a browser |
| The one-week casting window on an official DDA page, and whether the seventh day is inclusive. Also the separate DDA completion rule (completion request within 7 days of the final structural inspection), not modelled | `valid_until`, the candidate pack | The DDA structural inspection and building completion certificate pages, in a browser |
| Dubai Municipality route for structural inspection and soil submission through Dubai BPS | The mainland rows stay PARTIAL | The DBPS service page for service 4190 and the user guide |
| DEWA NOC validity and the 30-day resubmission | `dewa_building_noc`, `resubmission_dewa_noc` | The DEWA 2024 NOC guidelines |
| The applicant of many items (research "Applies" column UNVERIFIED) | The `obtainedBy` defaults | The authority service pages |
| Abu Dhabi, Sharjah and northern emirate rows | Candidate packs | Each portal, in a browser (research section 9) |
| The `dxb.dm.periodic_inspection` form fields | The profile stays `template_pending` | DM Building Control |
| The staff-documents design's watchtower interface | Section 2.8 | The branch, when pushed |

### 14.4 Deviations from the brief

- The design **moves** the requirement register out of the sketch in design 02 (decision AA-1) and proposes it, with the alternative, to the leader. The brief did not ask for this, and the reason is that gates, inspections and soil evidence must meet in one module.
- The rule-pack split into a verified and a candidate pack per jurisdiction (section 2.3) is a consequence of the library's per-pack verification flag, not of the brief.
- The seed file of section 11 is specified and not added, because the seed checker would have to accept it first.
- A `site_certified_items` register is included in R1 although spec 04 R-24 and R-25 place the plant check in R2, because the DM Safety Guide asks for the certificates on site at inspections (research finding 12). It can be cut without affecting the rest.
- No ledger, handover, roadmap or ADR file is edited.

## Appendix A. Rule-pack template data proposal

This is the proposal for the first seeded packs. It maps every row of the research register (`docs/product/research/uae-approvals-and-inspections.md`, sections 2 to 5) to an entry of the key family `authority.requirement.*`, an inspection type, a clock or a recurring certificate. It adds nothing the research did not find.

**How to read the tables.**

- **Label** is the research label for the fact that the item exists at the stated point, per jurisdiction: VERIFIED (the page was fetched and read), PARTIAL (a search excerpt, a partial load or a secondary source) or UNVERIFIED (no source was read). A row with two labels gives the first for the free zone or emirate named first.
- **Status** is `required`, `conditional` or `informational` (section 2.3). It follows the research column "Gates, validity, renewal": an item is `required` only where a source says it gates a step or is a required input. This mapping is the design's proposal. The research states the facts, and **the stage and gate columns are this design's mapping, not research facts**.
- **Obtained by** is the default party type of section 2.4. "(UNVERIFIED)" means the research found no source for the applicant.
- **List** marks the relation to spec 02 BP-3.3.1 ("Permit stage-gate templates: soil investigation, shoring and piling, enabling works, main building permit, structural modification, utility connections, BCC"): **S2** means the item belongs to one of those templates, **+** means it is **beyond** that list.
- **Pack.** Only rows whose label is VERIFIED enter the **verified** pack of their jurisdiction. Rows labelled PARTIAL or UNVERIFIED enter the **candidate** pack. A row marked "not seeded" is not entered anywhere: the research says not to seed it as a value, and it stays a tenant-editable note.
- Form numbers in the research (for example the DDA completion forms) are form identifiers, not document references. They go in the entry's `note`, and `referenceRequired` stays free text.
- All stage, gate and applicant mappings are re-checked by the rule-pack author before release (ADR-0006).

Gate abbreviations: PA `permit_application`, SS `site_start`, CR `completion_request`, HO `handover`, `-` none.

### A.1 Dubai

Jurisdictions: `emirate:dubai` (Dubai Municipality, DM) and `free_zone:dubai:dda` (Dubai Development Authority, DDA). Authority keys follow design 02 (`dxb.dm`, `dxb.dda`, `dxb.dcd`, `dxb.dewa`, `dxb.rta`).

| Key | Research | Item | Evidence | Stage / gate | Obtained by | Status | Label | List |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `plot_and_site_plan` | DXB-01 | Plot title, site plan, plot data | document | PD / PA | `developer` | required (DDA), informational (DM) | VERIFIED (DDA), UNVERIFIED (DM) | + |
| `master_developer_noc` | DXB-02 | Master developer NOC and gate level confirmation | document | PD / SS | `developer` (consultant UNVERIFIED) | conditional on `inMasterCommunity` | VERIFIED (DDA) | + |
| `consultant_appointment_letter` | DXB-03 | Appointment letter signed by owner and consultant (the contractor co-signs for permits) | document | PD / PA | `developer` | required | VERIFIED (DDA) | + |
| `geodetic_data_report` | DXB-04 | Land demarcation and geodetic data report, valid 6 months | document | DS / - | `lead_consultant` (UNVERIFIED) | informational | VERIFIED (name and validity). Not stated as a gate | + |
| `soil_investigation_report` | DXB-05, 06 | Soil investigation report (section 2.7) | soil_investigation | DS / PA | `lead_consultant` witnesses. Commissioning UNVERIFIED | required | VERIFIED (Administrative Resolution 37 of 2021 Art. 57, DDA Circular 645). PARTIAL (DM through Dubai BPS) | S2 (R2-09) |
| `preliminary_design_approval` | DXB-07 | Preliminary (concept) design approval, validity 12 months | document | DS / PA | `lead_consultant` | required (DDA) | VERIFIED (DDA), PARTIAL (DM service 3397) | + |
| `final_design_approval` | DXB-08 | Final design approval (architecture, structure, mechanical), validity 12 months | document | DS / PA | `lead_consultant` | required (DDA) | VERIFIED (DDA), PARTIAL (DM through Dubai BPS) | + |
| `civil_defence_design_approval` | DXB-09 | Civil Defence final design approval (fire and life safety) | document | DS / PA | `lead_consultant` (UNVERIFIED) | required | VERIFIED as a DDA input, PARTIAL (DCD pages 503) | + |
| `dewa_building_noc` | DXB-10 | DEWA building NOC (electricity and water). Validity pages conflict, so no `validityMonths` | document | DS / PA | `lead_consultant` or `main_contractor` (enrolled) | required | VERIFIED as a DDA input, PARTIAL (DEWA page, 403) | + |
| `telecom_noc` | DXB-11 | Telecom NOC (du or e&) | document | DS / PA | `lead_consultant` (UNVERIFIED) | required | VERIFIED (DDA) | + |
| `sewerage_confirmation` | DXB-12 | Sewerage and drainage confirmation | document | DS / PA | `lead_consultant` (UNVERIFIED) | required | VERIFIED (DDA) | + |
| `roads_approvals` | DXB-13 | Roads: vehicle access, traffic impact study, gate level | document | DS / PA | `lead_consultant` (UNVERIFIED) | conditional: a traffic impact study before the permit at 150 or more peak-hour trips | VERIFIED (DDA) | + (R2-26) |
| `conditional_design_nocs` | DXB-14 | Civil aviation, district cooling, DM Environment (pools, grey water, industrial use). The 90 m aviation threshold is UNVERIFIED and is not used | document | DS / PA | `lead_consultant` (UNVERIFIED) | conditional | VERIFIED for the list (DDA) | + |
| `contractor_licence_insurance` | DXB-15 | Contractor licence, classification, registry and insurance policy | document | BC / SS | `main_contractor` | required | PARTIAL (replacement rule VERIFIED, registry under Law 7 of 2025 PARTIAL) | + |
| `building_permit` | DXB-16 | Building permit with demarcation certificate. `submitGuard: PA`. DM validity 6 months, renewable 3 times; DDA 4 years (official source named) | permit | BC / SS | `lead_consultant` or `main_contractor` (Dubai: "consultants and contractors") | required | VERIFIED (DM service 3398) | S2 |
| `site_preparation_permit` | DXB-17 | Permit for construction site preparation (DM 3396) | permit | BC / SS | `main_contractor` | conditional | PARTIAL (name only) | S2 |
| `shoring_permit`, `sub_structure_permit` | DXB-17 | DDA shoring and sub-structure permits, validity 4 years | permit | BC / SS | `main_contractor` | conditional (excavation, basements) | VERIFIED (DDA) | S2 |
| `temporary_construction_permit` | DXB-17 | DDA temporary construction permit, validity 6 months | permit | BC / SS | `main_contractor` | conditional | VERIFIED (DDA) | S2 |
| `dewatering_permit` | DXB-18 | Groundwater dewatering permit (DM 3049) | permit | BC / SS | `main_contractor` (UNVERIFIED) | conditional (question: is dewatering needed) | VERIFIED (name and timing) | S2 |
| `hoarding_fence_road_noc` | DXB-19 | Hoarding, temporary fence, road works and traffic diversion NOCs | document | BC / SS | `main_contractor` | conditional | PARTIAL | S2 |
| `night_work_permit` | DXB-20 | Night work permit. Noisy work at night is 20:00 to 07:00; DDA zones allow work 07:00 to 20:00 | document | BC / - | `main_contractor` | conditional (night work planned) | VERIFIED (Safety Guide) | + |
| `safety_signs` | DXB-21 | Project information sign and safety instruction sign | record | BC / - | `main_contractor` | informational | VERIFIED (safety sign), UNVERIFIED (project sign, DM 11-1-1 title only) | + |
| `adjacent_building_survey` | DXB-23 | Adjacent-building condition survey before commencement | document | BC / SS | `main_contractor` with the consultant | required | VERIFIED (Safety Guide 2-16) | + |
| `safety_plan_approval` | DXB-24 | Contractor safety plan approved by the consultant, safety officer qualifications. `needsAcceptance: true` | document | BC / SS | `main_contractor` | required | VERIFIED (Safety Guide). PARTIAL (DDA officer notice) | + |
| inspection type `structural_pour` | DXB-25 | Structural inspection before each pour. Creates a casting window | inspection | CN / - | `main_contractor` | informational (per pour) | PARTIAL (the no-objection exists on the DDA page, the one-week window is from a third-party form only), PARTIAL (DM through Dubai BPS) | + |
| inspection types `piling`, `shoring`, `demolition` | DXB-26 | Shoring, piling and demolition inspections | inspection | CN / - | `main_contractor` | informational | VERIFIED (DDA) | + |
| inspection types `periodic_site`, `hse_site` | DXB-27, 28 | DM periodic and unannounced inspections, health and safety inspections | inspection | CN / - | `main_contractor` is the visit host | informational | VERIFIED (Local Order 3 of 1999 Art. 27, Decree 19 of 2025) | + |
| recurring certificates | DXB-29 | Cranes, rigging, hoists, scaffolds, pressure vessels (Appendix B.2) | record | CN / - | `main_contractor` | informational | VERIFIED (Safety Guide 2-15) | + |
| clock `accident_written_report` | DXB-30 | Accident notification, written report within 72 hours | clock | CN / - | `main_contractor` | informational | VERIFIED (Safety Guide 2-4-5) | spec 04 |
| `civil_defence_installation_inspection` | DXB-31 | Civil Defence installation inspections and product conformity | inspection | TC / CR | `main_contractor` or the fire-fighting subcontractor | required | PARTIAL | + |
| `lift_certificate` | DXB-32 | Lift and elevator inspection and certification | not seeded | TC / - | - | not seeded | 12-month examination has an official source named; handover gating not found | + (R2-07) |
| DDA completion inputs: `structural_completion_approval`, `final_demarcation_approval`, `third_party_building_survey_report` (not villas), `consultant_compliance_certificate` (`lead_consultant`), `owner_noc_for_completion` (`developer`), `traffic_impact_study_completion`, `sira_cctv_design_approval` (not villas), `sewerage_connection_approval` | DXB-37 | DDA building completion prerequisites | document | CP / CR | `main_contractor` unless stated | required | VERIFIED (DDA) | + |
| `civil_defence_completion_certificate` | DXB-34 | Civil Defence completion certificate. Gate CR in DDA, HO in DM | document | CP / CR (DDA), HO (DM) | `main_contractor` | required | VERIFIED (DDA completion list), PARTIAL (DM, DCD pages) | + |
| `building_completion_certificate` | DXB-33 | Pre-completion inspection and building completion certificate. `submitGuard: CR` | permit | CP / HO | `main_contractor` (the consultant reports completion, the owner can apply when both refuse) | required | VERIFIED (DM services 4191, 4133, Local Order 3 of 1999 Art. 25, DDA) | S2 |
| `final_survey_certificate` | DXB-35 | Final survey certificate | document | CP / HO | `main_contractor` | required | PARTIAL (industry source) | + |
| `utility_connection_electricity`, `utility_connection_water`, `utility_connection_sewerage`, `utility_connection_telecom` | DXB-36 | Permanent connections, each a document with the connection reference | document | CP / HO | `main_contractor` | required | PARTIAL (DEWA), VERIFIED (DDA sewerage approval) | S2 |
| `green_building_certificate` | DXB-38 | Al Safat green building | not seeded | CP / CR | - | required (mainland DM) | Official source named (Circular 10-1-1): no completion certificate without Al Safat Silver | + (R2-08) |
| `commencement_notice` | DXB-22 | A standalone commencement notice | not seeded | - | - | not seeded | UNVERIFIED. The permit is the start authority | + |

### A.2 Abu Dhabi (`emirate:abu_dhabi`, authorities `auh.dmt`, `auh.adcda`, `auh.taqa`)

All rows except one are candidates: most Abu Dhabi pages did not load (research section 3).

| Key | Research | Item | Evidence | Stage / gate | Obtained by | Status | Label | List |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `plot_and_master_developer_noc` | AUH-01 | Plot documents and master developer NOC | document | PD / - | `developer` | informational | UNVERIFIED in detail | + |
| `soil_investigation_report` | AUH-02 | Soil investigation permit and report review. Approved body and laboratory (Administrative Decision 365 of 2024); ENAS unconfirmed | soil_investigation | DS / PA | `lead_consultant` (UNVERIFIED) | required | PARTIAL (table of contents only) | S2 |
| `estidama_design_rating` | AUH-03 | Estidama Pearl design rating before the building permit. The minimum rating is UNVERIFIED (spec 02 UR-14) | document | DS / PA | `lead_consultant` | required | PARTIAL | + |
| `estidama_construction_rating` | AUH-03 | Construction rating before the completion certificate | document | CP / CR | `lead_consultant` | required | PARTIAL | + |
| `civil_defence_plan_approval` | AUH-04 | Abu Dhabi Civil Defence approval of plans, accredited fire and life safety consultancy | document | DS / PA | `lead_consultant` (UNVERIFIED) | required | PARTIAL | + |
| `utility_telecom_approvals` | AUH-05 | TAQA Distribution and e& approvals. Binaa phase 1 covers new private villas only | document | DS / PA | `lead_consultant` (UNVERIFIED) | conditional | PARTIAL (agreement VERIFIED) | + |
| `building_permit` | AUH-06 | Building permit. The engineering office applies; 30 days to decide, silence is refusal; lapses if not drawn in 12 months, void if not started in 6 months. `submitGuard: PA` | permit | BC / SS | `lead_consultant` or `main_contractor` (UNVERIFIED) | required | Official source named (Administrative Decision 182 of 2017) | S2 (R2-10) |
| `oshad_sf_registration` | AUH-07 | Contractor and consultant registration under ADOSH-SF v4.0 (formerly OSHAD-SF), and a safety plan per project | record | BC / - | `main_contractor` | informational | VERIFIED for scope. Per project UNVERIFIED | + (R2-11) |
| `phase_notification_and_report` | AUH-08 | Phase notification and joint certified phase report (Circular 9 of 2026). Not built in R1 | record | CN / - | `main_contractor` with the consultant | informational | PARTIAL (news report, text not read) | + |
| inspection type `technical_site_inspection` | AUH-09 | Technical site inspection requests, shoring to final, per Administrative Decision 182 of 2017 Art. 33 | inspection | CN / - | `main_contractor` (UNVERIFIED) | informational | PARTIAL | + (R2-12) |
| `completion_certificate` | AUH-10 | Completion certificate. Document list UNVERIFIED. `submitGuard: CR` | permit | CP / HO | UNVERIFIED | required | PARTIAL | S2 |
| `final_boundary_survey_certificate` | AUH-11 | Final boundary survey certificate, contractor only | document | CP / HO | `main_contractor` | required | PARTIAL (industry source) | + |
| `initial_occupancy_certificate` | AUH-12 | Initial occupancy certificate, issued to the contractor after the completion certificate. Valid up to 10 years | document | CP / HO | `main_contractor` | required | VERIFIED (Administrative Decision 1 of 2024) | + |
| `utility_connections` | AUH-14 | TAQA Distribution electricity and water connections | document | CP / HO | `main_contractor` (UNVERIFIED) | required | PARTIAL | S2 |
| occupancy certificate to the landlord | AUH-13 | Not seeded: it follows handover (L-042, L-049) | - | - | - | not seeded | VERIFIED, out of scope | - |

### A.3 Sharjah (`emirate:sharjah`, authorities `shj.sm`, `shj.sewa`, `shj.scd`)

| Key | Research | Item | Evidence | Stage / gate | Obtained by | Status | Label | List |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `ownership_deed_land_map` | SHJ-01 | Ownership deed, land map, owner identity | document | PD / PA | `developer` | required | VERIFIED | + |
| `consultant_licence_assignment` | SHJ-02 | Consultant licence and assignment letter | document | PD / PA | `developer` and `lead_consultant` | required | VERIFIED | + |
| `soil_investigation_report` | SHJ-03 | Soil examination report. Laboratory and engineer rules not found, so no soil entry | soil_investigation | DS / PA | `lead_consultant` (UNVERIFIED) | required | VERIFIED for the requirement | S2 |
| `engineering_drawings_approval` | SHJ-04 | Approval of structural, architectural and health plans, calculations, specification file | document | DS / PA | `lead_consultant` | required | VERIFIED | + |
| `sewerage_planning_survey_approval` | SHJ-05 | Sewerage department approval, planning and survey charts | document | DS / PA | `lead_consultant` | required | VERIFIED | + |
| `sewa_plans` | SHJ-06 | SEWA plans (electricity, water, gas), "for projects with property lands only". The 15 m rule is UNVERIFIED and not used | document | DS / PA | `lead_consultant` | conditional | VERIFIED for the list | + |
| `communication_plans` | SHJ-07 | Telecom operator plans | document | DS / PA | `lead_consultant` | required | VERIFIED | + |
| `civil_defence_plans` | SHJ-08 | Civil Defence drawing approval. The municipality list names commercial and industrial; Sharjah Civil Defence states it for buildings generally | document | DS / PA | `lead_consultant` | required (confirm once for residential) | VERIFIED for the line, UNVERIFIED for a residential G+10 | + (R2-17) |
| `civil_aviation_permit` | SHJ-09 | Civil Aviation permit for 15 floors and above. A G+10 has 11 floors | document | DS / PA | `lead_consultant` | conditional on `storeysAboveGround` of at least 15 | VERIFIED | + |
| `building_permit` | SHJ-10 | Building permit. Applicant UNVERIFIED. `submitGuard: PA` | permit | BC / SS | UNVERIFIED | required | PARTIAL | S2 |
| `concrete_inspection_forms`, `roof_cube_results` | SHJ-11 | Original concrete element inspection forms and the last roof cube test results | document | CN / CR | `main_contractor` | required | PARTIAL (Mleiha municipality page) | + |
| `consultant_completion_check` | SHJ-12 | Consultant verifies the building against the approved drawings | document | CP / CR | `lead_consultant` | required | PARTIAL | + |
| `building_completion_certificate` | SHJ-13 | Completion certificate with its documents (inspection form, permit copy, licences, clearance letter, telecom execution certificate). `submitGuard: CR` | permit | CP / HO | `developer` (UNVERIFIED) | required | VERIFIED for Mleiha, PARTIAL for the city of Sharjah | S2 |

### A.4 Northern emirates (candidate pack only, lowest confidence)

Official pages returned errors or little (research section 5). Every row below is PARTIAL or UNVERIFIED except RAK-03. None enters a verified pack until each portal is read in a browser.

| Key | Research | Item | Stage / gate | Status | Label |
| --- | --- | --- | --- | --- | --- |
| `ajm.building_permit_approvals` | AJM-01 | Building permit and service-entity approvals (EtihadWE, Etisalat, sewerage, Civil Defence except residential and agricultural) | BC / SS | required | PARTIAL (R2-27) |
| `ajm.soil_foundation_test` | AJM-02 | Soil report, a permit document | DS / PA | required | Official source named (R2-15) |
| `ajm.completion_certificate` | AJM-03 | Completion certificate with inspection reports, roof insulation warranty, Civil Defence letter, security compliance certificate, sewerage form | CP / HO | required | PARTIAL |
| `rak.soil_testing` | RAK-01 | Soil testing for all buildings, by a Municipality-registered ISO/IEC 17025 laboratory | DS / PA | required | Official source named (R2-13) |
| `rak.building_permit_noc` | RAK-02 | New building permit with utility NOCs (RAK Gas, Etihad Water and Electricity, Public Services, e& or du) | BC / SS | required | PARTIAL (R2-14) |
| `rak.completion_certificate` | RAK-03 | Completion certificate (service ZS06): approved preliminary handover from the project parties, Barjeel green materials report, Civil Defence certificate for industrial, commercial, educational, investment and multi-storey buildings | CP / HO | required | VERIFIED (RAK service card) |
| `uaq.permit_fire_safety_noc` | UAQ-01 | Building permit with Civil Defence fire-safety NOC for commercial buildings and residential G+3 and above | BC / SS | conditional | UNVERIFIED, do not seed as fact (R2-16) |
| `uaq.completion_certificate` | UAQ-02 | Completion certificate with as-builts, utility connection certificate, fire systems certificate | CP / HO | required | UNVERIFIED, do not seed as fact (R2-16) |
| `fuj.permit_noc` | FUJ-01 | Building permit with Etihad Water and Electricity, Civil Defence and telecom NOCs | BC / SS | required | UNVERIFIED, do not seed as fact (R2-16) |
| `fuj.completion_certificate` | FUJ-02 | Completion certificate with as-builts, Etihad Water and Electricity letter, fire-safety certificate | CP / HO | required | UNVERIFIED, do not seed as fact (R2-16) |

**Second pass (`docs/research/rule-pack-sources.md` section 10).** The uaefreezonefinder guides behind the four Umm Al Quwain and Fujairah rows cannot be traced to an official source. Sharjah has a city municipality and eight others, and Falaj Al Mualla and Dibba Al Fujairah have their own, so one municipality key per emirate is not enough. Abu Dhabi's silence on a permit is refusal and Ras Al Khaimah's is approval; a requirement entry needs a field for that.

### A.5 Counts

The research register has 75 rows (Dubai 38, Abu Dhabi 14, Sharjah 13, Ajman 3, Ras Al Khaimah 3, Umm Al Quwain 2, Fujairah 2). This appendix groups some of them into one table row. Counted from the marks above, **48 table rows are beyond spec 02's BP-3.3.1 list** (Dubai 28, Abu Dhabi 10, Sharjah 10) and 16 belong to its templates (Dubai 9, Abu Dhabi 4, Sharjah 3). The 28 Dubai rows are the "about 20" the brief expected.

## Appendix B. Other rule data proposed

### B.1 Inspection types (`authority.inspection_type.<slug>`)

| Slug | Authority kind | Initiator | Creates a casting window | Label |
| --- | --- | --- | --- | --- |
| `structural_pour` | municipality | requested | yes where a verified clock exists | PARTIAL (DDA window from a third-party form), PARTIAL (DM) |
| `piling`, `shoring`, `demolition` | municipality | requested | no | VERIFIED (DDA) |
| `periodic_site` | municipality | unannounced or requested | no | VERIFIED (DM Local Order 3 of 1999 Art. 27) |
| `hse_site` | hse_authority | unannounced | no | VERIFIED (Decree 19 of 2025 Art. 4, 6, 7, 8) |
| `fire_systems_installation` | civil_defence | requested | no | PARTIAL |
| `electrical_connection` | utility | requested | no | PARTIAL |
| `pre_completion_joint` | municipality | requested | no | PARTIAL (the joint committee, lifecycle section 3.1) |
| `final_survey` | survey | requested | no | PARTIAL |
| `technical_site_inspection` | municipality | requested | no | PARTIAL (Abu Dhabi) |
| `other` | any | either | no | - |

### B.2 Recurring certificates (`authority.recurring_certificate.<category>`)

All VERIFIED (DM Safety Guide for Construction Works, 2-15). Issuer is an accredited inspection body approved by the competent authority. **These are Dubai Municipality values and must not be applied elsewhere** (`docs/research/rule-pack-sources.md` section 10, R2-18): Sharjah gives 6 months for persons-lifting equipment, accessories and mobile elevating platforms, 12 months for other lifting equipment and a scaffold inspection every 7 days; DDA zones ask for a scaffold certificate no more than a week old; the federal floor asks for a weekly written scaffold inspection and a yearly hoist examination. The DM Safety Guide says 6 months for hoists and DM guideline GU48 says 12: the question is open.

| Category | Interval | Notes |
| --- | --- | --- |
| `crane` (cranes and lifting equipment) | 12 months | A changed machine voids the old certificate |
| `rigging` | 6 months | |
| `hoist` | 6 months | With a 3-monthly check (`interimCheckMonths: 3`) |
| `scaffold` | 6 months | And after alteration |
| `pressure_vessel` | 12 months | |
| `operator` | 12 months | Person record: owned by the staff-documents design, listed here for completeness |

### B.3 Soil entries (`authority.soil_investigation`)

| Jurisdiction | Entry | Label |
| --- | --- | --- |
| `emirate:dubai` | `accreditationBodies: ["EIAC"]`, laboratory approval, licensed geotechnical engineer, consultant witness | VERIFIED (Administrative Resolution 37 of 2021 Art. 57) |
| `free_zone:dubai:dda` | As Dubai, plus the soil report folded into final design, shoring, piling and excavation applications from 1 January 2026 | VERIFIED (DDA Circular 645) |
| `emirate:abu_dhabi` | Approved body and laboratory; ENAS (ISO/IEC 17025) unconfirmed | PARTIAL (R2-09) |
| `emirate:ras_al_khaimah` | ISO/IEC 17025 laboratory registered by the Municipality, all buildings | PARTIAL (R2-13) |
| `emirate:sharjah` | Sharjah City: licensed soil laboratory, boreholes at least 8 m deep on a grid of at most 30 m, one to 30 m | Official source named (2026 building guide, art. 12.9) (R2-28) |
