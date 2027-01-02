# Design: Dashboards and scheduled reports (R1)

- **Status:** Draft, written by a worker session for the leader. Implementers follow it slice by slice (section 10).
- **Date:** 2026-12-07
- **Spec:** `docs/product/modules/01-platform-core.md` sections 3.3.1, 3.4.1, 8.8 and 9 (dashboards and scheduled reports, upgrade U-10). The widget list comes from the party catalogue (`docs/product/PARTIES.md`, open PR #62, branch `claude/p1-party-model`, section 3). Where this design and a spec differ, section 9.3 lists the edits needed.
- **Decisions it builds on:** ADR-0004 (modular monolith, no cross-module table reads), ADR-0005 and its amendments (tenancy, table classes TEN, WSH, GRT, PRV and CON, party scope), ADR-0011 (project picker, `/api/auth/tenants`), ADR-0013 (transactional outbox, thin events), ADR-0015 (notifications, proposed), ADR-0017 (document generation and exports, proposed), the live progress report design (PR #75), the meetings and daily logs design (PR #79, the `Blockers` port) and the API conventions (PR #71). Threats: T-02, T-16, T-17, T-30 and T-41 in `docs/security/threat-model.md`.
- **Ledger:** L-016, L-023, L-025, L-026, and the owner rulings the leader relayed: L-038 (one dashboard per party type), L-039 (subcontract money never reaches consultant or client views, subcontractor delays do), L-041 (the role dashboard shows everything about that person on the project), L-042 to L-044 (platform ends at handover, host is consultant or project owner, R1 login parties). These entries were not on `main` when this was written. The text here follows the leader's messages.
- **Not covered:** visual layout and pixel design (the web slices follow spec 01 section 8), the BI and OData feed (R2, section 10.4), the AI helper (ADR-0008), the document renderer internals (ADR-0017).

## 1. Scope and summary

R1 ships **one dashboard engine**. Every R1 login party has a default dashboard built from a template for its party type, filtered by what the signed-in user may see. The same engine powers the portfolio view, the exports (PDF and Excel) and the emailed report schedules.

### 1.1 Decisions at a glance

| ID | Decision | Section |
| --- | --- | --- |
| DB-1 | A widget is a registered, versioned definition: id, class, permissions it needs, a Zod parameter schema, a Zod result schema, a freshness class, and a data provider owned by the module that owns the data. | 2 |
| DB-2 | Default dashboards are **templates in code**, one per R1 login party type. The landing page is the template minus every widget the user lacks permission for. Hiding, reordering and choosing a date range are view preferences under `dashboard:view`. Adding widgets and named dashboards needs `dashboard:create` and `dashboard:edit`. | 2.4, 2.5 |
| DB-3 | Every widget reads through one `DashboardQueryService` that takes a **`ScopeDescriptor`** from the policy service and nothing else. There is no widget code path that reads a table without it. | 3.2 |
| DB-4 | Three data classes. **L (live)** for small indexed reads. **R (read model)** for aggregates that scan many rows. **S (snapshot)** for certified or exported numbers. A read model is a materialised aggregate **grouped by every attribute the policy predicate reads**, recomputed by the owning module's stats port after a debounced dirty mark from outbox events. | 3 |
| DB-5 | A **scope-expressibility router** answers from a read model only when the viewer's scope is fully expressible in the model's dimensions. Otherwise it runs the live query. It never approximates. | 3.4 |
| DB-6 | Aggregates never include anything outside the viewer's scope: no unscoped totals, no denominators, no "of N" figures. Contract money (class CON) is summed only over the contracts the viewer's participant may see. Subcontractor delays are time-only (class WSH) and reach consultants and client. | 3.5 |
| DB-7 | Valkey caches widget results with a key built from tenant, project, widget, parameters, the **scope key** (a hash of the canonical scope descriptor) and a per-source version counter. **Anything that depends on a restricted (A8) access list is cached per user or not cached, never under the shared scope key.** Invalidation bumps the counter. Staleness is always shown in the UI. | 4 |
| DB-8 | Charts use **d3-scale and d3-shape with our own React SVG components** in a pure `packages/charts` package. The same components render on screen and, through ADR-0017, in the PDF. Every chart ships with a data table. | 5 |
| DB-9 | Exports are document jobs (ADR-0017) with audience `requester`. This design defines the data contract the templates consume. Excel goes through the one `ExportWriter`. | 6.1 |
| DB-10 | Schedules run in Asia/Dubai. Each recipient gets **their own render under their own scope**, re-checked at send time. Delivery is **in-app first**: each run creates a Reports entry and an in-app notification per recipient. Email is a channel of the ADR-0015 planner, raised from an outbox event, with an S0-only body and a link, following the user's preferences and quiet hours. No direct send. | 6.2 to 6.4 |
| DB-11 | The aggregate-leak suite (section 10.2) is a merge gate: an oracle that computes every number by brute force through the policy service, a metamorphic "outside records change nothing" test, cache cross-contamination, and mutation checks. | 10.2 |
| DB-12 | **One combined calendar** (U-44) is a read model built at request time over source ports, with no stored copy. The policy service filters inside each source. Day, week and month views, and one revocable, expiring, hashed-token `.ics` feed per user. | 11 |
| DB-13 | The lines of gap analysis §5.5 for U-40, U-41 and U-44 are numbered acceptance criteria (AC-U40-n, AC-U41-n, AC-U44-n). | 12 |

### 1.2 Release reality check

The widget list in PARTIES.md is the end state. R1 can show only what R1 modules produce. Spec 01 section 3.3 gives these catalogue releases: `progress`, `rfi`, `submittal`, `wir`, `mir`, `ncr`, `snag`, `ptw`, `hsekpi`, `noc`, `dsr`, `man_hours`, `labtest`, `drawing`, `meeting_action` are R1. `delay_event`, `contract`, `ipc`, `variation`, `eot_claim`, `bond` and `schedule` are R2 in the catalogue, **but L-045 moves variations, specification deviations and extension-of-time records to R1** (their valuation into payment certificates stays R2), so W15 and the deviation widget have R1 data and the commercial test of this design starts in R1 (section 10.2). `contract`, `ipc` and `bond` stay R2. `po`, `grn` and `stock` are R3. `closeout`, `tc`, `green` and `budget` are R4. Section 2.3 marks each widget with the release in which its data exists, and the framework is built so a widget ships in the slice of the module that owns its data (section 10).

## 2. Widget model

### 2.1 Definition

A widget definition lives in code, next to the module that owns the data, and is registered at boot. The registry is validated at startup and fails fast on a duplicate id, a permission string missing from the catalogue (spec 01 R-34), or a result schema field that is not annotated with a sensitivity class.

```ts
// packages/contracts/src/dashboards/widget-definition.ts (design sketch, not final code)
type WidgetClass = 'tile' | 'trend' | 'table' | 'chart' | 'list';
type DataClass = 'L' | 'R' | 'S';
type Freshness = 'live' | 'near_real_time' | 'periodic';

interface WidgetDefinition<P, R> {
  id: `W${string}`;                  // stable id from the catalogue (section 2.3)
  version: number;                   // bumped on any result-schema change
  class: WidgetClass;
  dataClass: DataClass;
  requires: { allOf: Permission[]; anyOf?: Permission[] };  // exact catalogue strings
  paramsSchema: ZodType<P>;          // allow-listed parameters only
  resultSchema: ZodType<R>;          // every field annotated S0 or S1 (S2 only for CON widgets)
  freshness: Freshness;
  provider: WidgetProviderRef;       // port implemented by the owning module
  scopeClass: 'WSH' | 'PRV' | 'CON' | 'USER';   // what the widget reads (section 3.5)
  a8: 'none' | 'split' | 'per_user';             // how restricted (A8) records are kept out of shared cache entries (4.2)
  availableFrom: 'R1' | 'R2' | 'R3' | 'R4';
  title: { en: string; ar: string };
}
```

Rules:

- **Permissions are all-of.** A widget with `anyOf` (W07, W14 and W38 in section 2.3) renders each source section only when the viewer holds that section's permission. It never shows a section with a hole where data was withheld.
- **A widget is never shown with partial data to hide a permission gap** (PARTIES.md landing rule). If the viewer lacks the required permissions, the widget is absent from the layout and from the catalogue, and a direct request returns `404 NOT_FOUND`, the same answer as for an unknown id.
- **Result schemas are strict and contain no unscoped totals** (section 3.5). A contract test rejects any field named `total*`, `projectTotal`, `all*` or `denominator` that is not annotated as scoped.
- **Money is integer minor units with a currency code. Percentages are integer basis points (10 000 = 100 %). Calendar dates are `YYYY-MM-DD` in Asia/Dubai. Instants are UTC ISO 8601.** These follow the leader rulings and ENGINEERING_STANDARDS section 8.

### 2.2 Widget classes

| Class | Shows | Example | Rendering |
| --- | --- | --- | --- |
| `tile` | One KPI with label, value, unit, optional delta and status | Open RFIs, days to handover | HTML. No chart library. |
| `trend` | A KPI with a sparkline or a series over time | Weekly closed snags | `packages/charts` line or area |
| `chart` | A full chart with axes | Physical S-curve (planned against actual) | `packages/charts` |
| `table` | Ranked or grouped rows, sortable, with a row link to the record | Delays by package or subcontractor | HTML `<table>` |
| `list` | Short ordered items that link to records | My Work, ball in court, blocking issues | HTML list |

Tiles, tables and lists need no chart code, so the landing page paints before the chart chunk loads (section 5.4).

### 2.3 Catalogue

W01 to W34 are the ids in PARTIES.md section 3 (spec 01 owns the permission strings). **W35 to W47 are proposed here (most are thin consumers of other designs, section 2.3 notes)** to carry the owner's L-041 and client-oversight asks. They are listed under "Catalogue requests" (section 9.1) for the leader to place in PARTIES.md.

Legend. Data class: L live, R read model, S snapshot. Scope: WSH shared on the project (still filtered by A1 to A4), PRV party-private, CON contract-scoped money, USER the signed-in user's own items. "From" is the release in which the source data exists (section 1.2).

| Id | Widget | Class | Data | Scope | Permission(s) | From |
| --- | --- | --- | --- | --- | --- | --- |
| W01 | My Work | list | L | USER | `my_work:read` | R1 |
| W02 | Ball in court | list, tile | L | WSH (A2) | `ball_in_court:read` | R1 |
| W03 | Progress against plan (certified progress is the headline, claimed progress a labelled secondary figure) | tile, chart | L (progress module reads) | WSH (A2, A4) | `progress:view` | R1 |
| W04 | Programme health | tile | R | WSH | `schedule:view` | R2 |
| W05 | Open RFIs | tile, table | R | WSH (A2, A3) | `rfi:view` | R1 |
| W06 | Submittals status | tile, table | R | WSH (A2, A3) | `submittal:view` | R1 |
| W07 | Inspections (WIR, MIR) | tile, table | R | WSH (A2, A3, A4) | `wir:view` or `mir:view` | R1 |
| W08 | NCRs | tile, table | R | WSH (A2, A4) | `ncr:view` | R1 |
| W09 | HSE KPIs | tile, trend | R | WSH (project, or own organisation) | `hsekpi:view` | R1 |
| W10 | Permits to work | tile, list | R | WSH (A2, A4) | `ptw:view` | R1 |
| W11 | Snags and deficiencies | tile, trend | R | WSH (A2, A4) | `snag:view` | R1 |
| W12 | NOC and permit tracker | table | L | WSH | `noc:view` | R1 |
| W13 | Contract summary | tile | R | CON | `contract:view` | R2 |
| W14 | Payment claim status (R1: number, period, stage, due date, days late, holder; no amount for anyone but the raising contractor, L-062) and payment certificates (R2, contractor only) | table | R | GRT for status, PRV for the amount (spec 05 section 5.0) | `ipc:view` or `subcontract_payment:view` | R1 status, R2 certificates |
| W15 | Variations: register, status, days and owner decision. **No money in R1** (L-062: the owner is asked about variation prices when that work is planned). Never a subcontract amount (L-039). It counts only what the reader's variation register shows: the parties of the contract, the client side and the consultants; another contractor nothing, not even that a variation exists (M13-1b). A card with no amount holds no CON record | table | L (contracts module port, per contract at read time) | CON | `variation:view` | R1 (L-045), valuation into IPCs R2 |
| W17 | Retention and bonds | table | R | CON. Retention for the raising contractor only, because it reveals the gross claim (L-062). Bonds as CON | `bond:view` | R2 |
| W18 | Subcontract status | table | R | CON | `subcontract:view` | R2 |
| W19 | Manpower and attendance | tile, trend | R | WSH (A2 own organisation) | `man_hours:view` (own organisation), `attendance_headcount:view` (counts by company and trade, each cell of fewer than 5 people folded) | R1 |
| W20 | Deliveries and orders | table | R | CON | `po:view` | R3 |
| W21 | Handover documents | list | L | WSH (A1, A2) | `document:view` | R1 |
| W22 | Meetings and actions | list | L | WSH (A1, A2) | `meeting_action:view` | R1 |
| W23 | Test and inspection results | table | R | WSH (A2) | `labtest:view` | R1 |
| W24 | Testing and commissioning | tile | R | WSH | `tc:view` | R4 |
| W27 | Drawing register status | tile, table | R | WSH (A2, A3) | `drawing:view` | R1 |
| W28 | Sustainability and green | tile | R | WSH | `green:view` | R4 |
| W29 | Cost against budget | chart | S | PRV (own budget) | `budget:view` | R4 |
| W30 | Delay events and EoT claims (cost part) | table | R | CON | `eot_claim:view` | R2 |
| W32 | Approval queue with SLA clock | list | L | USER (A6) | `approval_step:review` | R1 |
| W33 | Delays by cause party, package or subcontractor (time and impact only). Cause set: `owner`, `consultant`, `main_contractor`, `mep_contractor`, `subcontractor`, `supplier`, `authority`, `neutral` (with `neutral_cause` = `weather`, `force_majeure` or `other`) and `unknown`. There is no "mixed" | table, chart | L (progress and blocker reads) | WSH, project-wide, no amount, rate or margin-derivable field | `progress:view` for the delay figures (PR #75 `delaysByParty`), and `blocker:view` for the blocker section (`Blockers.summary` by cause class) | R1 |
| W34 | Handover prerequisites: authority certificates and NOCs (R1 variant). The full handover dossier checklist is the R4 variant | list | L | WSH | `noc:view` (R1), `closeout:view` (R4 dossier) | R1 variant, R4 full |
| **W35** | **Blocking issues** (who blocks whom, and who is responsible) | list | L (`Blockers` port) | WSH | `blocker:view` (name proposed for spec 01 U-38, section 9.1) | R1, when the spec 01 blocker register (U-38) lands |
| **W36** | **Handover countdown and timeline adherence** | tile, chart | L (progress module reads) | WSH, no money | `progress:view` | R1 |
| **W37** | **Delay and progress alerts** | list | L (progress module reads) | WSH, no money | `progress:view` | R1 |
| **W38** | **My inspections and meetings** (upcoming). A thin view of the combined calendar of section 11 | list | L | USER | `calendar:view` | R1 |
| **W39** | **Materials pipeline** (MAS approved, MIR inspected, delivered to site) | table | R | WSH (A2, A3) | `mir:view` and `submittal:view` | R1, reads the delivery log (`docs/design/deliveries-and-site-stock.md`). R3 adds the PO and goods received note |
| **W40** | **Project organisation** (names, roles and companies only) | tree, list | L (`OrgChart` port) | WSH | `org_chart:view` (defined in the staff documents design, PR #93) | R1 |
| **W41** | **Current issues** (one view: open RFIs, NCRs, snags, blockers, overdue approvals, each with its count and a link) | tile, table | L and R | WSH, in scope only | `rfi:view`, `ncr:view`, `snag:view`, `blocker:view`, `approval_step:review` (`anyOf`, each section by its own permission) | R1 |
| **W42** | **Specification deviations** | table | L (deviations port) | WSH time and effect flags, CON amounts only on the contract row | `deviation:view` (PR #83) | R1 |
| **W43** | **Latest weekly minutes** (the most recent issued minutes) | list | L (`LatestMinutes.get`) | WSH | `minutes:view` | R1 |
| **W44** | **Authority inspection results** (scheduled, result, comments) | table | L (authority inspections port) | WSH | `authority_inspection:view` (PR #96) | R1 |
| **W45** | **Approved samples gallery** (client side, built on W39) | list (photos) | L (`ApprovedSamples` port) | WSH, no money | `approved_sample:view` (PR #94) | R1 |
| **W46** | **Deliveries and site stock (lite)** (expected this week, late, awaiting inspection, quarantined, and the quantity on hand per material) | tile, table | L | WSH (A2), no money | `delivery:view` and `site_stock:view` (`docs/design/deliveries-and-site-stock.md`) | R1 |
| **W47** | **Authority fines**: cause, authority and responsible party, with the amount for the client side and the main contractor only (authority approvals design section 2.6.4, L-061) | table | L (authority penalties port) | WSH, amount restricted | `noc:view` | R1 |

Notes on the new widgets:

- **W35 Blocking issues** answers the owner's example, a ceiling that is not ready and stops a CCTV subcontractor, with the responsible party named. **The register is not built here.** The cross-party blocker entity, its permissions, ports and events belong to spec 01 (gap analysis U-38 onwards) and are designed against the `Blockers` port in PR #79 (section 2.9). W35 is a **thin consumer**: it reads `Blockers.summary` and the blocker list through that port under the viewer's scope, and each row shows what is blocked, who is blocked (`blocked_org`), **who is responsible** (`blocking_org`), since when, and a link. Invalidation follows the thin event `blocker.status_changed.v1` (PR #79 EV-7). W35 ships when the register ships. It needs one permission string, which does not exist yet: `blocker:view` is the working name, to be set by spec 01 (PR #79 request CR-5, section 9.1).
- **W36 Handover countdown and timeline adherence** is a **thin consumer** of the progress module's public reads (PR #75, overview, series and milestones). PR #75 owns the locked baseline, the planned and actual series, the adherence figures and the milestones, including the `handover` milestone that is the countdown target (calendar days and working days, stopping when the taking-over certificate is certified, #75 section 4.4). This design owns no progress data, evaluates no baseline and keeps no progress read model. The widget shows what #75 returns and the age of that answer. Names of the reads are as in #75 and are aligned in the slice that builds the widget.
- **W37 Delay and progress alerts** is a **thin consumer** of the alerts read of the progress module (PR #75 section 4). The evaluator, the rules, the thresholds and the recipients are #75's. They are free of money by construction. **A delay attributed to a subcontractor reaches consultants and the client (L-039)** through #75's alert rules, and this widget lists them. Delay events by package or subcontractor stay in W33. Notifications for new alerts are raised by #75 through ADR-0015, not by this widget.
- **W03 Progress against plan** shows **certified** (consultant-approved) progress as the headline figure and **claimed** progress as a second, clearly labelled figure ("claimed by the contractor, not yet certified"), so a client never mistakes a claim for a certified number (PR #75 section 2.4: a certified roll-up never mixes in a claimed value).
- **W34 Handover prerequisites** is split. Authority certificates and NOCs are prerequisites of handover from R1 (L-040, spec 04), and the NOC records exist in R1 (`noc:view`), so the R1 variant lists them. The full close-out dossier (`closeout`) is R4. Spec 04 must mark which authority records are handover prerequisites (section 9.3).
- **W39 Materials pipeline** shows, per material, the approval (`submittal` of kind MAS or sample), the material inspection (`mir`) and, since the owner kept the delivery log and site stock lite in R1 (L-052, U-51), the delivered state read from the delivery log. **W46** is the log and stock view itself. Goods received notes, POs and valuation stay R3 (`grn`, `stock`, W20). Q-3 is resolved.
- **W40 Project organisation (L-046)** shows **names, roles and companies only**: no documents, no contact details, no expiry or compliance data. It is a thin read of the `OrgChart` port, which is built from participants, appointments and role assignments (the party catalogue, PR #62, on `main`) and, for named positions, from the project organisation chart in the staff documents design (PR #93, section SD-9), which owns the data model. Who sees which person follows the participant visibility rules inside that port, not this module. It is a tree with a table alternative (5.3).
- **W45 Approved samples gallery (L-050)** is for the client side and is built on W39: an approved row in W39 drills into it. It lists **approved samples only** (a withdrawn or unapproved sample never appears), each with the **as-submitted photos and the as-approved photos**, the reference, system and areas. It carries no money. The data is the WSH register that the material samples design (PR #94, decision MS-2) publishes by a deliberate publication step, so this module reads the register and never the submittal rows, which are GRT. That design owns the data and the checks against installed material.

### 2.4 Default dashboards for the R1 login parties

The R1 login parties are the developer, PMC, cost consultant (PQS), lead consultant, supervision consultant, invited design sub-consultants, the enabling contractor and the main contractor (L-044, L-061). Subcontractors and suppliers have no user and so no dashboard. They are grouped into three portals (client side, consultant, main contractor), each with its own navigation, landing dashboard and widget set. Testing labs, TPI agencies, authorities, the master developer, insurer, bonding bank are record-only in R1 and have **no dashboard**. There are no resident or facility-management dashboards (L-042).

The template for each type starts from PARTIES.md section 2 and keeps only the widgets whose data exists in R1 (section 2.3). The commercial widgets (W13 to W18, W20, W29, W30) are in each template **from the release in which they exist**: a template lists them, and the landing rule hides them until their permission exists. Adding them later is therefore a registry change, not a template rewrite.

| Party type | R1 default widgets | Commercial widgets, in the template from R2 | Notes |
| --- | --- | --- | --- |
| `developer` | W01, W32, W36, W03, W41, W35, W33, W37, W43, W42, W15, W44, W45, W40, W02, W12, W34, W22, W09, W14, W19, W47 | W13, W29 | The **owner dashboard** (section 2.7). 22 widgets, inside the limit of 30. W14 shows claim status without amounts. W19 shows counts by trade and company only. |
| `pmc` | W01, W02, W32, W03, W36, W37, W35, W41, W05, W06, W22, W09, W33, W34, W42, W43, W44, W45, W15, W46, W40, W14, W19, W47 | none | Acts for the client within its delegation. W15 shows what its variation register shows (M13-1b): as a consultant or on the client side, every variation shared with it, whether or not it is a party of the contract. |
| `cost_consultant` | W01, W32, W03, W15, W40, W14 | W29, W30, W17 | W03 is **proposed**: the PQS verifies valuations against certified progress and PARTIES.md lists no R1 widget for it. Section 9.1. |
| `lead_consultant` | W01, W02, W27, W06, W05, W07, W08, W22, W03, W33, W35, W40, W14, W19, W47 | none | |
| `supervision_consultant` | W01, W02, W07, W08, W11, W22, W09, W10, W33, W35, W36, W46, W40, W14, W19, W47 | none | |
| `design_subconsultant` | W01, W02, W27, W06, W05, W07, W40 | none | Own discipline only (A3). |
| `enabling_contractor` | W01, W02, W03, W07, W05, W06, W10, W19, W27, W22, W35, W38, W39, W46, W40, W14 | none | Own contract only. |
| `main_contractor` | W01, W02, W03, W05, W06, W07, W08, W10, W19, W33, W12, W34, W35, W38, W39, W46, W22, W15, W40, W44, W45, W14, W47 | W17, W18, W20, W30 | |

### 2.5 The role dashboard (L-041)

L-041 says each person's dashboard shows **everything related to them on the project**. The default templates above cover it, mapped as follows. Every line is filtered by the user's scope (A1 to A4) and permissions, so "their scope" means exactly what the policy service returns for them.

| L-041 item | Widget |
| --- | --- |
| Drawings, specifications and documents for their scope | W27, W21, plus W06 for submittals |
| Their tasks | W01, W32 |
| Progress against plan and what is pending | W03, W36 |
| Material deliveries and site inventory for their scope | W46 (delivery log and site stock lite) and W39 (approval, MIR and delivered state). Full stock in R3 |
| Weekly-meeting notes and actions for them | W22 |
| Inspections and meetings they take part in | W38 (the combined calendar, section 11), W07 |
| Blocking issues between parties, with who is responsible | W35 |

**The package view (U-40).** Subcontractors have no user (L-061), so the package view is the main contractor's: its default dashboard filtered to one named subcontractor. It joins drawings and specifications (W27, W06), tasks (W01), progress (W03), deliveries and site stock (W46), blockers (W35) and meeting items about that subcontractor (W22). Section 12.1 defines the package and gives its acceptance criteria.

**Customisation limits.** Ceilings in spec 01 section 3.4.1 give `dashboard` as: developer export, create, edit, share. Consultant export only. Contractor create, edit, share, export. Every role also holds `dashboard:view` in the baseline (section 3.3.1). The design therefore separates two things:

- **View preferences** (hide, reorder, collapse a widget, choose a date range or location filter within the widget's allowed parameters) are stored per user and participant under `dashboard:view`. This gives every party, including consultants, the personalisation PARTIES.md promises, without granting a permission outside their ceiling. A preference can only narrow or reorder what the template and permissions already allow.
- **Adding a widget from the catalogue, creating a named dashboard, and sharing** need `dashboard:create`, `dashboard:edit` and `dashboard:share`. Consultants do not hold these by default, so they keep the default dashboard plus preferences. A tenant admin can grant more inside the ceiling.

Whether this reading of the ceilings is intended is open question Q-1.

Hard limits, all enforced by the API and the database: 30 widget instances per dashboard, 10 named dashboards per user per project, a layout document of at most 32 KB, parameters only from each widget's allow-list, a date range of at most 24 months, and a refresh interval no shorter than the widget's freshness class allows (the UI cannot poll faster).

### 2.6 The client oversight dashboard

The developer and PMC open a project from anywhere (the picker lists projects across tenants, ADR-0011) and need five answers without asking for a report: **progress** (W03), **open issues** (W05, W08, W11 counts and W35), **time to handover** (W36 countdown), **timeline adherence** (W36, from the progress module's baseline and series) and **delay alerts** (W37, from the progress module's alerts). These are all class WSH with no money, so L-039 holds by construction.

Because it is used remotely and often on a phone, three constraints apply: the first load fetches at most the above widgets (nine requests, each answered from the cache or a read model, section 3), each widget response is at most 32 KB, and a weekly emailed PDF or Excel (section 6) gives the same view without a login. The five answers form the **oversight band**, the first section of the `developer` and `pmc` templates, and section 12.2 gives its acceptance criteria.

### 2.7 The owner dashboard (L-045)

The owner (the developer, who is the party that invests) opens the developer template. L-045 lists eight things it must show. All of them are widgets of the one engine, filtered by the owner's permissions and scope, and each reads through the owning module's public port. This design builds none of the data.

| # | The owner's item | Widgets and source |
| --- | --- | --- |
| 1 | Progress against the handover date, as a chart | **W36 and W03**, from the progress module's series (PR #75) with the **handover marker** (the `handover` milestone) on the chart. Certified progress is the headline, claimed progress is labelled secondary. |
| 2 | Current issues, as one view | **W41**: open RFIs, NCRs, snags, blockers and overdue approvals in one panel, each count linking to its own list. Every count is in scope only (3.5). |
| 3 | Delays and who caused them | **W33**: `delaysByParty` from the progress module (PR #75) plus the blocker register `byCauseClass` (`Blockers.summary`). The **canonical cause set** is `owner`, `consultant`, `main_contractor`, `mep_contractor`, `subcontractor`, `supplier`, `authority`, `neutral` and `unknown`. `neutral` carries `neutral_cause` = `weather`, `force_majeure` or `other`. There is no "mixed". Time and impact only (L-039). |
| 4 | The latest weekly minutes | **W43**: `LatestMinutes.get` through `GET /v1/projects/{projectId}/minutes/latest` (design 03 meetings, section 2.7a). An empty result when none is visible. |
| 5 | Specification deviations | **W42**: the deviations port of the variations and deviations design (PR #83). |
| 6 | Variations (for example after heavy rain) | **W15**: the variations port of PR #83. In R1 it shows number, title, status, days and `hasCost`, and no amount (L-062). The time effect of a subcontractor delay is WSH (days, no amount). |
| 7 | Inspection results | **W44**: authority inspections (design 04 quality section 2.5.1 and the authority inspections design, PR #96), plus W23 for laboratory results. |
| 8 | Items waiting for the owner to approve or reject | **W32** (approval queue with the SLA clock). Variations and deviations that wait for the owner arrive as ADR-0014 work items from the ports in PR #83, so W32 needs no special case. |

W15 carries no money in R1, so the leak test (AL-10) still starts in R1 (section 10.2).

### 2.8 Shell-level slots

**Assistant slot (L-049).** The read-only assistant is a chat widget at the bottom of **every screen for every logged-in party** (ADR-0008 Amendment 2). It is not a dashboard widget: it is not in any template, not in the catalogue, not hideable by a preference, and not part of an export. The dashboard design only **reserves the slot**: the app shell keeps a bottom region (a landmark with an accessible name, last in the tab order, never covering content or a chart's data table, collapsed by default on a phone, mirrored in right-to-left). The assistant design (ADR-0008 Amendment 2, work item B4) owns what goes in it. The dashboard engine passes the assistant nothing, so the assistant cannot see what a widget shows, and it reads project records only through its own policy-checked tools.

## 3. Data sources

### 3.1 The problem

ADR-0005 Amendment 4 says plainly that for class WSH tables **row-level security separates tenants and projects, not parties** (threat T-02). A guest subcontractor acts inside the host tenant's context. So a database `COUNT(*)` that is correct for tenant isolation can still count another party's records, and a cached or pre-aggregated number can leak the same way. For dashboards the *whole* defence is that every aggregate is computed from exactly the rows the viewer may see. This section says how.

### 3.2 One entry point and one scope object

- The policy service resolves, per request, a **`ScopeDescriptor`** for the viewer on the project. It holds what the A1 to A4 predicates read: tenant, project, `partyOrgId`, participant id, the set of contract ids the participant may see (class CON), discipline ids (A3), the set of location subtree ids (A4), and the policy version. **A8 is not part of the shared descriptor.** Restricted records depend on the individual viewer's access lists, so the descriptor carries only `userId` and an `accessListVersion` (a counter bumped when any access list on the project changes) for the code that must handle restricted records (4.2), and the shared `scopeKey` is computed without them.
- `DashboardQueryService.query(widgetId, params, scope)` is the **only** way a widget gets data. Providers receive the scope object and build their SQL from it. There is no provider signature that omits it, and a lint rule bans importing a database client in a widget provider outside the owning module's repository (ENGINEERING_STANDARDS section 2, ADR-0004).
- Providers are owned by the module that owns the data (RFIs by spec 02, NCRs by spec 04, progress by spec 03). The dashboards module never reads another module's tables. Each owning module exposes a **stats port** (section 3.3) and the dashboards module consumes it through the public interface, as ADR-0013 D4 requires of consumers.
- The tenant context is opened with the existing `withTenant` helper, so forced RLS still applies under every query. Party scope is added **in the query**, never by filtering rows after the fetch (T-02 control 1).

### 3.3 Three data classes

| Class | What it is | When to use it | Freshness | Scope handling |
| --- | --- | --- | --- | --- |
| **L, live** | A direct indexed query through the owning module, run per request (and cached for seconds). | Small reads: a user's own queue, a list of at most 50 rows, a count bounded by an index range that returns in single-digit milliseconds. | Current at request time, cached for at most 15 s. | The query carries the full predicate. |
| **R, read model** | A dashboards-owned table of grouped counts or series, recomputed from the source. | Any aggregate that scans a project's records, any trend, any portfolio view. | Within 60 s of the event (proposed target, Q-9), with the computed-at time shown. | Grouped by every attribute the predicate reads (3.4). |
| **S, snapshot** | A persisted, immutable result, taken in one transaction. | Certified or exported numbers (the issued progress report, an export a user will quote). | As of the snapshot time, which is stored and shown. | Taken under one scope, stored with its scope key. |

**How a read model is built (decision).** A read model is **recomputed, not incrementally patched**. An outbox consumer (ADR-0013) receives a thin event such as `rfi.status_changed`, which names the record and version, and does one thing: mark `(tenant, project, source)` dirty with a timestamp. A debounced job (default 15 s, jittered) recomputes the affected source by calling the owning module's **stats port**, which runs the grouped query inside the tenant context and returns rows. The job replaces that source's rows for the project in one short transaction and stamps `computed_at` and the source watermark.

Why recompute and not apply deltas. A delta needs the record's previous state, but events are thin by rule (ADR-0013 D6), so a delta consumer would have to keep a per-record fact table that duplicates the source. A recompute is exact by construction, self-healing after a missed or duplicated event, idempotent (the same dirty mark twice does the same work once), and needs no per-record state. The price is repeating a group-by over a project's records at most every 15 s per dirty project, which the measurements below show is cheap.

### 3.4 The grouping rule and the router

**Grouping rule (the core guarantee).** A read model for a source is grouped by **every record attribute that the viewer's predicate may read** for that source. For R1 status rollups that is `(project, kind, status, owner_org, assigned_org)`, matching A2 ("`owner_org` or `assigned_org` is its own organisation"). Every row in the rollup then represents records that are **all visible or all invisible** to a given viewer, so summing the visible rows gives exactly the count the viewer is entitled to. A row can never be "partly visible".

The rule has a direct consequence for the other attributes:

| Attribute | In the rollup? | Handling |
| --- | --- | --- |
| A1 project membership | key column | The project is in the key. A user outside the project gets no rows (404 at the route). |
| A2 party and organisation | key columns (`owner_org`, `assigned_org`) | Included. |
| A3 discipline or trade | key column only for sources where the spec scopes by discipline (submittals, RFIs, drawings) | Included for those sources. |
| A4 location scope | **not** in the rollup in R1 | A viewer whose scope carries an A4 restriction is routed to the live query. A location subtree is hierarchical, and grouping by every leaf defeats the point of a rollup (measured below). |
| A6 workflow assignment | not applicable | W01, W02 and W32 are user-specific and always class L. |
| A8 restricted records | **excluded** from the rollup | The rollup holds only unrestricted records. Restricted records the viewer is on the access list of are counted by a separate live query and added to the rollup result **after** the cache (4.2). They are few by definition. |
| Class CON money | **no read model** | Computed per contract at read time by the owning module, under the viewer's participant through the CON policy (ADR-0005 Amendment 4), and summed only over `scope.contractIds` (3.5). There is no CON rollup table and no new FORCE RLS exception. |

**Router.** For each request the query service checks whether the viewer's scope descriptor is fully expressible in the read model's dimensions. If it is (no A4 restriction, no restricted records in play, only A1 to A3), it sums the visible rows and adds the viewer's restricted part. If not, it runs the live query with the full predicate. The decision and its reason are returned in the response `meta` (3.6). **The router never approximates, never falls back to a coarser model, and fails closed:** an unknown scope field routes to the live path.

### 3.5 What an aggregate may and may not contain

1. **Only visible records are counted.** There is no figure that includes a hidden record, including a total, a rate, a rank or a percentage of a total.
2. **No unscoped denominators or totals.** "12 of 140 RFIs are overdue" would tell a subcontractor that 140 RFIs exist. A ratio uses an in-scope denominator or is not shown. A result schema field that carries an unscoped total is rejected by the contract test (2.1).
3. **Hidden objects do not show in counts or lists, and do not leave a gap.** A portfolio lists only projects the viewer belongs to. A project the viewer cannot see is absent, never a zero row.
4. **Class CON money follows the contract (L-039).** CON widgets compute over `scope.contractIds` only: the contracts where the viewer's participant is one of the two parties or holds a contract role. A consultant, PMC, cost consultant or client **never** has a domestic-subcontract or supplier contract id in that set, so no total, S-curve, earned-value figure, export or alert can include its value. A "derived total" cannot be rebuilt by subtraction because no figure that includes it exists on the screen or in the payload. NSC amounts follow the `nsc_client_visibility` project setting, which is off until the owner rules (PARTIES.md question m).
5. **Site status follows the project (class WSH).** Subcontractor delays, progress, manpower and NCRs are visible up the chain, as time and impact only. A mixed record is split in two rows (ADR-0005 Amendment 4), and a delay widget reads the WSH row, which has no amount or rate.
6. **Party-private data (class PRV)**, for example a party's own budget (W29), is read under the restrictive party predicate (`owner_org_id` equals the viewer's organisation) and is never part of a cross-party aggregate.
7. **Read-model tables carry a class.** Each read-model table declares exactly one class in the schema registry (WSH for status rollups, PRV for party-private figures), enables and forces RLS, and the existing fitness test covers it (ADR-0005 Amendment 4). The registry also marks every `rm_*` table **read only through the `DashboardQueryService`**, and a test fails if any other module selects from one.
8. **Anything derived from a CON record is CON (leader ruling R7).** Child rows, snapshots, renditions (an export file), comments, index rows, events and notifications built from contract money carry the `contract_id` and follow the `contract_party` policy. WSH and GRT rows and events carry **no amounts and no ids of CON rows**, at most a `has_cost` flag. Free text on a WSH or GRT row that could hold a price is a leak, so it belongs on the CON row. A stored export or report delivery whose template has `commercialScope: contract` is therefore a CON record (the R2 tables in 7.1).

### 3.6 Response envelope and meta

Every widget response is `{ data, meta }`. `meta` is diagnostic, holds no business data, and is what support reads when a user says a number is wrong.

```ts
interface WidgetMeta {
  widgetId: string; widgetVersion: number;
  source: 'live' | 'read_model' | 'snapshot' | 'cache';
  routerReason?: 'scope_expressible' | 'a4_scope' | 'restricted_records' | 'unknown_scope_field';
  computedAt: string;        // UTC ISO 8601, when the numbers were computed
  sourceWatermark?: string;  // last outbox event reflected in a read model
  staleness: 'fresh' | 'stale' | 'failed';
  scopeKey: string;          // opaque hash, see 4.2
  durationMs: number;
}
```

### 3.7 Measurements

I measured the live and read-model paths on PostgreSQL 16.15 in this build container, so the choice of data class rests on numbers and not on guesses.

**Method.** Synthetic data, uniform random, 4.5 million rows in one `records` table (a stand-in for the status columns of RFIs, submittals, WIRs and snags). 20 tenants of 150 000 rows, plus one tenant of 1.5 million rows across 10 projects. Row-level security forced on `tenant_id`, queried as a role without `BYPASSRLS`, tenant bound with `set_config(..., true)` inside a transaction. Indexes on `(tenant, project, kind, status)`, `(tenant, project, owner_org)`, `(tenant, project, assigned_org)` and `(tenant, project, created_at)`. The rollup is grouped by `(tenant, project, kind, status, owner_org, assigned_org)`. Median of 7 runs of `EXPLAIN (ANALYZE)` **execution time**, warm cache, local socket, `shared_buffers` 256 MB, parallel query off, `fsync` off. The appendix has the queries.

| Query | Rows scanned | Live (ms) | Read model (ms) |
| --- | --- | --- | --- |
| Q1 status counts by kind, subcontractor scope, one project | 150 000 | 12.8 | 4.1 |
| Q2 portfolio counts, developer scope, 10 projects | 1 500 000 | **601** | **11.4** |
| Q3 weekly trend over 12 months, one project and kind | 150 000 | 13.1 | 1.2 |
| Q4 open count, A2 plus a location range (A4), one project | 150 000 | 7.2 | not used (live) |

Reading the numbers:

- A project-wide group-by costs about 8.6 ms per 100 000 rows in this setup. At the 2 million rows per project that spec 01 uses as its seeded dataset, a live group-by would be about 170 ms **before** network, serialisation and the other widgets on the page, against a read budget of 300 ms p95. So any aggregate that scans a project's records is class R.
- The portfolio over 10 projects (601 ms) misses the budget by itself. It must come from a read model (11 ms).
- The live A4 count (Q4) is fast because the location range and the organisation prune the scan. This supports routing A4 viewers to the live path.
- **Rollup size.** 215 715 rollup rows for 4.5 million records, about 4 300 per project at most (6 kinds × 5 statuses × 12 × 12 organisation pairs). An earlier version grouped by location and discipline as well and produced 2.99 million rollup rows for 3 million records, which is no compression at all. That result is why A4 is not a rollup dimension.
- Correctness check: for one viewer, the live count and the rollup sum matched (25 805 against 25 805).

**Caveats, stated plainly.** Uniform random data is the worst case for rollup compression and not realistic for orgs and statuses. The numbers exclude network and the Node layer, and one machine is not a load test. They justify the choice of class, not a service-level promise. Slice S2 repeats the measurement in CI against a seeded dataset with `EXPLAIN (ANALYZE, BUFFERS)` evidence in the PR (ENGINEERING_STANDARDS section 11), and the thresholds in this section move if the CI numbers disagree.

**Cost model.** Storage is about 0.4 MB of rollup per project and 0.2 MB of daily KPI rows per project per year, which is negligible. Recompute cost at 2 million rows is about 170 ms of database time per dirty project per 15 s window, so a busy project costs under 2 % of one core. Without any cache, 50 users each loading 12 widgets every 30 s would run 20 queries a second. With the scope-keyed cache (section 4), distinct work is about (distinct scope keys × widgets) / TTL, for example 20 scope keys × 12 widgets / 60 s = 4 queries a second against read-model rows at about 5 ms each.

## 4. Refresh, caching and staleness

### 4.1 Layers

1. **Browser.** TanStack Query holds results per `(projectId, widgetId, params)` for the session. It is cleared on logout and on tenant or project switch (T-17 control 4). `Cache-Control: no-store` on every API response (T-17 control 3). ETags come from the content version, never the id alone.
2. **Valkey.** A read-through cache on the widget result.
3. **PostgreSQL.** The read-model tables and the live path are the truth.

### 4.2 Keys

All keys come from one typed `CacheKey` builder that requires a tenant. Raw string keys are banned by lint (T-17 control 1).

```text
dash:{tenantId}:{projectId}:{widgetId}:v{widgetVersion}:{paramsHash}:{scopeKey}:{sourceVer}
```

- **`scopeKey`** is the SHA-256 of the canonical JSON of the `ScopeDescriptor` fields that the widget's query reads, plus the policy version. Two users with identical effective scope share an entry, which is what makes the cache effective, and it is safe because the key is derived from the scope and not from the user. User-specific widgets (class USER) put the user id in the key instead.
- **Restricted (A8) records never enter a shared entry.** Two viewers can have the same descriptor and different access lists, so a value that depends on an access list under the shared `scopeKey` would leak counts. Each widget declares how it keeps this safe (`a8` in 2.1). `split`: the cached value is the **unrestricted** aggregate under the shared key, and the viewer's restricted part is a separate live query merged in after the cache, never cached under a shared key. `per_user`: the whole value is cached under a key that adds `userId` and `accessListVersion` (used by list widgets whose rows mix restricted and unrestricted records). `none`: allowed only for a source that cannot contain restricted records, and a registry test with restricted fixture rows fails the build if a widget declares `none` over a source that can.
- **Completeness is tested, not assumed.** A test enumerates every field of the `ScopeDescriptor` type and asserts that changing any one of them changes the key (AL-3). A new field that someone forgets to add to the key fails the build.
- **`sourceVer`** is a per-`(tenant, project, source)` counter in Valkey. The dirty-mark consumer and the recompute job bump it. Because the version is in the key, invalidation needs no key scanning and an old entry simply stops being read and expires by TTL.
- A role or attribute change bumps the policy version, which changes every affected `scopeKey` within the 60 s bound in spec 01 R-21.

### 4.3 TTLs and behaviour

| Data class | Cache TTL | Why |
| --- | --- | --- |
| L | 15 s | Keeps a page refresh cheap without hiding a change for long. |
| R | 120 s, and invalidated by the version bump | The recompute job runs within about 15 s of an event. |
| S | the snapshot's lifetime | Immutable. |

TTLs carry random jitter of up to 20 %. A miss is **single-flight**: one request computes while others wait for the result for at most 2 s, then compute themselves, so a cold project does not stampede the database. Entries are at most 64 KB, and keys per project are bounded.

**Valkey unavailable.** The cache is an optimisation and the database is the truth, so on a Valkey error the service computes from PostgreSQL behind a per-tenant concurrency limit, logs `DASHBOARD_CACHE_UNAVAILABLE` at `warn` with the request id, and increments a metric. This is the one place a handler continues after an error, and it is safe because no result depends on the cache.

**Which Valkey.** ADR-0013 D12 requires `noeviction` for the BullMQ instance, which is wrong for a cache. In client production the dashboard cache uses a **separate Valkey instance** with an eviction policy (the same pattern as the session store in ADR-0011). In the demo, where one instance is shared, every key has a TTL and the cache is bounded in total size. This is a follow-up for ADR-0012 and ADR-0013 (open question Q-10).

### 4.4 Staleness is always shown

Every widget shows when its numbers were computed, in Asia/Dubai and in the user's language ("Updated 14:05, 2 min ago"), taken from `meta.computedAt`.

| `meta.staleness` | When | UI |
| --- | --- | --- |
| `fresh` | `now − computedAt` within twice the freshness target | Quiet "Updated" text. |
| `stale` | Older than that, or the recompute job for the source is behind | Warning icon **and** text ("Updated 25 min ago, may be out of date"). Never colour alone. |
| `failed` | The source has failed recompute for 3 consecutive runs | The last good value is kept, marked failed, with a retry control and the error code. |

Staleness is announced to assistive technology with a polite live region only when it changes, not on every refresh.

## 5. Charts

### 5.1 Decision

**d3-scale 4.0.3 and d3-shape 3.2.1 (both ISC licence) with our own React SVG components, in a new pure package `packages/charts`.** The package has no DOM access and no state. It turns data and a size into SVG, so the same code renders in the browser and, through `renderToStaticMarkup` (React documents this for static HTML), inside the ADR-0017 report templates. One chart implementation therefore serves screen and PDF.

### 5.2 Evidence

Versions and licences are from the npm registry on 2026-12-07 (`npm view`). Sizes are measured: esbuild bundle, minified, ESM, React and React DOM external, gzip level 9, for the set of charts we need (line, area, bar and a time or linear axis).

| Option | Version, licence | Measured gzip | Fit |
| --- | --- | --- | --- |
| **d3-scale and d3-shape plus own SVG** | 4.0.3 ISC and 3.2.1 ISC | **21.9 KB** for scales, line, area, arc and pie | Chosen. Smallest. Full control of semantics, RTL and the table alternative. Pure functions, so it server-renders. |
| Recharts | 3.11.3 MIT | 138.8 KB for line, area and bar | Good defaults, but 139 KB for a landing page that has a 200 KB initial budget. Its source contains an `accessibilityLayer` option, but I did not test its screen-reader output. |
| Apache ECharts | 6.1.0 Apache-2.0 | 188.7 KB for line and bar, grid, tooltip, aria, SVG renderer | Powerful, heaviest. Not needed for R1 chart types. |
| Chart.js | 4.6.3 MIT | not measured | Canvas, so no DOM for assistive technology and no server render for the PDF. Rejected on the structure, not the size. |
| uPlot | 1.6.32 MIT | not measured | Canvas, time-series only. Rejected for the same reason. |

The web bundle today is about 171 KB of a 200 KB gzip initial budget (`apps/web/scripts/check-bundle-budget.mjs`), so a 139 KB library would not fit in the initial path and would slow the landing page even as a lazy chunk. Documentation read: d3-shape `line` and d3-scale `scaleTime` (d3js.org), React `renderToStaticMarkup` (react.dev), and the W3C WAI tutorial on complex images (section 5.3).

**Risk.** Writing our own thin chart layer is more code than adopting a library. It is bounded: R1 needs four chart types (line, area, step or S-curve with two series, and horizontal bar), a time axis and a linear axis, and a legend. The d3 primitives do the geometry. Revisit if R2 needs charts we cannot build in a day (Gantt, histograms with brushing), at which point ECharts behind a lazy route is the fallback.

### 5.3 Accessibility, RTL and the table alternative

- **Every chart has a data table.** A chart is a `<figure>` with a `<figcaption>` that holds a one-sentence summary ("Progress is 4.2 points behind plan at 3 December") and a disclosure that contains the same data as a real `<table>`. This follows the two-part alternative (short and long description) in the W3C WAI "complex images" tutorial and meets WCAG 1.1.1. The SVG is `role="img"` with `aria-labelledby` pointing at the figcaption, and its marks are `aria-hidden`, so a screen reader reads the summary and then the table once, not every mark.
- **Keyboard.** The table and the disclosure are keyboard operable. Pointer users get tooltips, and the table gives keyboard users the same values, so no per-point keyboard navigation is required in R1.
- **Not colour alone.** Series differ by dash pattern and marker shape and are labelled directly on the line, and status uses icon plus text. Colours come from design tokens (ENGINEERING_STANDARDS section 10) with 3:1 contrast against the background for graphical objects.
- **Reduced motion.** No animation by default, and none at all under `prefers-reduced-motion`.
- **RTL.** Layout uses logical properties and the existing locale formatters (`apps/web/src/i18n/format.ts`), including the user's digit choice (Western or Arabic-Indic, spec 01 section 8.11). SVG text carries `direction` and `unicode-bidi: isolate` so an English reference number inside Arabic text renders correctly. Legends and axis titles are placed by logical side. The chart component takes `timeAxisDirection: 'follow-document' | 'ltr'`, defaulting to follow the document, so a time series runs right to left in Arabic. **This default needs an Arabic reviewer** (open question Q-8) and is changeable by one prop.
- **Tests.** Golden SVG snapshots in English and Arabic, axe checks on the dashboard route in the existing Playwright setup, and a template lint that fails when a chart has no summary or no table.

### 5.4 Bundle and loading

- `packages/charts` is loaded with `React.lazy` on the widgets that need it. Tiles, tables and lists need no chart code, so the landing page paints from them first. Chart placeholders have a fixed height, so a late chart causes no layout shift (CLS 0.1 or less).
- Proposed budget (ENGINEERING_STANDARDS section 10 allows a per-route budget): the dashboard route chunk, including `packages/charts`, at most 60 KB gzip, checked by the existing bundle script extended to named lazy chunks. The initial 200 KB budget is unchanged.
- Chart widgets fetch in parallel with the chunk, so the chunk load adds no waterfall.

## 6. Exports and scheduled reports

### 6.1 Exports through ADR-0017

Modules never call a renderer. A dashboard or report export is a **document job** (ADR-0017 D6): `POST /v1/projects/{projectId}/document-jobs` with a template id, parameters, locale, format and an `Idempotency-Key`. It returns `202`, and the worker assembles, renders, hashes and stores the file. This design registers the templates and supplies the data assembler. It adds no second export path.

| Template id | Format | `audience` | `commercialScope` | Permission | Release |
| --- | --- | --- | --- | --- | --- |
| `dashboard.snapshot` v1 | PDF, XLSX | requester | none | `dashboard:export` | R1 |
| `report.portfolio` v1 | PDF, XLSX | requester | none | `report:export` and `dashboard:export` | R1 |
| `report.ball_in_court` v1 | XLSX | requester | none | `report:export` | R1 |
| `report.approval_turnaround` v1 | PDF, XLSX | requester | none | `report:export` | R1 |
| `report.hse_kpi` v1 | XLSX | requester | none | `hsekpi:export` | R1 |
| `dashboard.snapshot.commercial` v1 | PDF, XLSX | requester | contract | `dashboard:export` and `report:export` | R2, after ADR-0005 Amendment 4 (CON, PR #62) is on `main` |

These are the outputs listed in spec 01 section 9 for R1 (portfolio, per-role dashboard, ball in court, approval turnaround) plus the HSE KPI export from spec 04. The PDF layout of each is ADR-0017's `packages/doc-templates`. Commercial variants wait for the CON policy, as ADR-0017 D7 states.

**Data contract the templates consume.** The assembler runs under the **requester's** view (ADR-0017 D7, `audience: requester`) by calling the same `DashboardQueryService` as the screen, so a file never exceeds what the requester could fetch. It produces one validated document, which is also the render snapshot.

```ts
// packages/contracts/src/dashboards/report-dataset.ts (design sketch)
interface ReportDataset {
  schemaVersion: 1;
  projectId: string;
  generatedAt: string;                 // UTC ISO 8601
  timeZone: 'Asia/Dubai';
  locale: 'en' | 'ar';
  digits: 'latn' | 'arab';
  viewer: { userId: string; participantId: string; partyType: PartyType };
  scopeKey: string;                    // same hash as the cache key
  policyVersion: number;
  scopeStatement: 'only_records_you_can_see';
  filters: { from?: string; to?: string; locationId?: string; organisationId?: string };
  sections: Array<{
    widgetId: string;
    widgetVersion: number;
    title: { en: string; ar: string };
    computedAt: string;                // freshness is printed on the page
    staleness: 'fresh' | 'stale' | 'failed';
    body: KpiBody | SeriesBody | TableBody | ListBody;
  }>;
}
interface KpiBody { kind: 'kpi'; valueInt: number; unit: 'count' | 'bp' | 'days';
                    numerator?: number; denominator?: number; }   // denominator is in scope only
interface SeriesBody { kind: 'series'; xKind: 'date' | 'week' | 'month'; unit: 'count' | 'bp';
                       series: Array<{ key: string; label: Bilingual; points: Array<[string, number]> }>; }
interface TableBody { kind: 'table'; columns: Array<{ key: string; label: Bilingual; type: 'text' | 'int' | 'bp' | 'date' | 'money_minor' }>;
                      rows: Array<Record<string, string | number | null>>; currency?: string; }
interface ListBody  { kind: 'list'; items: Array<{ recordRef: string; label: string; due?: string }> }
```

Rules the contract enforces:

- Numbers are typed: counts are integers, percentages are basis points, money is `money_minor` with one currency code. Nothing is formatted before the template, and the template formats with ICU for the locale and digit setting (ADR-0017 D2).
- Every field carries a sensitivity annotation. R1 datasets contain S0 and S1 only. `money_minor` appears only in the `commercial` templates.
- A section carries its own `computedAt`, so a printed dashboard says how old each number is. A stale or failed section is printed as such, never silently.
- Free text (a record title in a list or table) is allowed. Excel goes through the one `ExportWriter` (ADR-0017 D4), which writes text as string cells and prefixes `=`, `+`, `-`, `@`, tab, carriage return and line feed, so a title typed by one party cannot run as a formula for another (T-41).
- **Excel layout.** One sheet per widget, a first sheet "About" with the project, viewer party type, filters, generated time in Asia/Dubai, and the scope statement. R1 Excel carries data, not native charts. The PDF carries the charts, drawn by `packages/charts`.
- Limits come from ADR-0017: 1 000 000 rows, 100 MB, a wall-clock bound. A dashboard export is far below them.

### 6.2 Schedules: model

A schedule belongs to one owner (`report_schedule:create`) and produces runs. The unit of work is **one run, one recipient**.

- **Cadence:** daily, weekly (a weekday) or monthly (a day of month, or the last working day), at a local time of day. **Time zone is fixed to `Asia/Dubai`** in R1 (UTC+4, no daylight saving, spec 01 section 8.11). The schedule stores the local rule and a computed `next_run_at` in UTC. Weekend and holidays use the project calendar (spec 01 section 6.6): a "weekly on Sunday" rule is fine, and a "next working day" option reads the calendar.
- **Minimum interval is daily.** No hourly schedules, to bound load and email volume.
- **Content:** a report from the table in 6.1 (a dashboard snapshot of the owner's template, or a standard report), a format (PDF or Excel), a language (English, Arabic, or each recipient's own locale) and filters.
- **Recipients:** **platform users on the project only. This is a deliberate decision, not an omission:** there are no free email addresses in R1, because access cannot be checked for an address that is not a user. Record-only parties (authorities, the bank) therefore cannot be recipients (Q-12).
- **Bounds:** 20 schedules per user per project, 50 recipients per schedule, 2 concurrent renders per tenant.

### 6.3 Schedules: run algorithm

1. A ticker job every minute selects due schedules with `FOR UPDATE SKIP LOCKED` and, in the same transaction, inserts a `report_run` row with `(schedule_id, scheduled_for)` **unique**, advances `next_run_at`, and writes a thin outbox event `report_schedule.run_due` (job id only). The unique key makes the run idempotent across ticker restarts and duplicate events.
2. The consumer (ADR-0013) opens the tenant context and **re-checks the owner**: still a participant, still holding `report_schedule:view` and the report's permissions. If not, the schedule is paused with `owner_no_longer_eligible` and the owner's organisation admin is notified.
3. For each recipient it **resolves the recipient's own scope** and checks, at send time, that the recipient holds `report:view` (or `dashboard:view` for a snapshot), holds the permission of **every** widget in the report, and has a project membership. A recipient who fails is **skipped, not served a reduced file**, a `report_delivery` row records `skipped_no_access`, **no Reports entry, notification or email is created for them**, and the owner sees the count in the run history. An owner who wants a narrower report for a narrower audience makes a second schedule.
4. Recipients with an identical `scopeKey`, locale and format share one render. Each distinct scope gets its own document job (ADR-0017 D6), assembled under **that recipient's scope, never the owner's**. A schedule therefore can never widen anyone's audience (ADR-0017 D7, "a scheduled job never widens its audience").
5. When the document job completes, the worker marks the `report_delivery` row `ready` and, in the same transaction, writes a thin outbox event `report_delivery.ready.v1` (ids only). The **ADR-0015 planner** consumes it, re-checks `canView` for the recipient, and creates the in-app notification. The email is a channel decision of the same planner (6.4). There is no direct send, no public send API, and no network call inside a transaction.
6. A missed run (the system was down) runs **once** if it is within 24 hours of its time and is skipped and logged otherwise, so a long outage does not send a week of reports at once.
7. Failures retry with backoff, then go to the dead-letter path with a `report_run.status = failed` and an error code. A failed run never blocks the next one.

### 6.4 Schedules: delivery, in-app first

L-041 says everything lives in the app. So the in-app delivery is the primary one, and email is a channel that follows the user's settings.

- **Reports entry.** The `report_delivery` row is the recipient's entry in a **Reports** list in the app (`GET /v1/projects/{projectId}/report-deliveries`). It shows the report, the period, the generation time (Asia/Dubai), the age of the data, and the stored file, visible to that recipient only (ADR-0017 D7). Nothing depends on the email arriving.
- **In-app notification.** The planner creates one notification per recipient, in class `outcome` (ADR-0015 D4: in-app and email default on, email deferred in quiet hours, digest allowed, the user may disable). The row points at the delivery.
- **Registered notification type.** This module registers `01.report_delivery_ready` once at boot (ADR-0015 D1), reacting to `report_delivery.ready.v1`, with a Zod `paramsSchema` that holds **S0 fields only**: `deliveryId`, a `reportKind` code from an enum, `periodFrom` and `periodTo` as dates, and `generatedAt`. There is no free text. The content is produced at read and send time by the module's `describe` function, from current state.
- **Email.** It follows the user's notification preferences and the ADR-0015 quiet-hours deferral (default 20:00 to 06:00 in the user's time zone). The body is the ADR-0015 S0 body: report title (from the template, not from a record), the period, the generation time in Asia/Dubai, and a **deep link** to the Reports entry. **No figures** by default: spec 01 section 3.5 gives S0 as "titles, statuses, dates" and does not classify counts, so counts are out unless a tenant opts in (`reportEmailIncludesCounts`, default off), and then at most five counts taken from the recipient's own render. No S1 to S4 value, no names, no record text, and nothing from outside the recipient's scope. S1 never goes in an email in R1 (ADR-0015).
- **No attachment and no presigned URL.** The link opens the app, requires sign-in, then offers the file. A presigned URL is a bearer credential that a forwarded mail would leak (T-18). Attaching a PDF would need a change to the ADR-0015 channel port and is a business question (Q-7). It would be refused for any template with `commercialScope: contract`.
- **Per recipient.** Each notification and message is addressed to one recipient and built from that recipient's delivery. There is no shared message with a recipient list.
- **Locale and control.** The recipient's language and digit setting. The footer links to notification preferences (`notification_pref:edit`). A recipient who has muted the type is skipped for email with `skipped_muted` and still gets the Reports entry.
- **Hostile-fixture test.** A delivery that must not reach a user (a recipient without rights, a commercial report for a consultant) produces **no Reports entry, no notification, no count increment, no digest line and no email** on every path, as ADR-0015 requires of its own hostile fixture.

## 7. Data model, API, permissions and audit

### 7.1 Tables

Every table carries `tenant_id`, `project_id` (where project-scoped), `created_at`, `updated_at` and a `row_version` (spec 01 R-5) for optimistic locking. IDs are UUIDs. Every table declares one class (ADR-0005 Amendment 4), enables and forces RLS, indexes every foreign key, and uses composite foreign keys that include `tenant_id` and `project_id`. Timestamps are `timestamptz`. Money, where a CON read model holds it, is `bigint` minor units with a currency code.

| Table | Class | Purpose | Key columns and constraints |
| --- | --- | --- | --- |
| `dashboard_preference` | PRV (per person) | View preferences per user and participant: hidden, order, collapsed, per-widget parameters. **Visible only to its owner.** | `(tenant_id, project_id, participant_id, user_id)` unique. `layout jsonb` validated by Zod and capped at 32 KB. |
| `dashboard` | PRV (per person: its owner) | Named dashboards created under `dashboard:create`. **Visible to the owner and, through `dashboard_share`, to grantees only.** | `owner_user_id`, `kind` (`personal`, `shared`), `name_en`, `name_ar`, `based_on_template`, `template_version`, `layout jsonb`, CHECK on widget count. Max 10 per user per project. |
| `dashboard_share` | PRV grant table of `dashboard` | Who a shared dashboard is shared with. **Visible to the dashboard's owner and to the grantee only.** | `dashboard_id`, `grantee_participant_id`. Sharing shares the **layout**, never data. Each viewer's own scope applies, and widgets they cannot see are dropped. |
| `rm_status_rollup` | WSH | R-class rollup of record counts | `(tenant_id, project_id, source, kind, status, owner_org_id, assigned_org_id, discipline_id)` plus `n int`, `computed_at`, `watermark`. |
| `rm_kpi_daily` | WSH | Daily counts for trends | `(tenant_id, project_id, source, kind, day)` plus `n`. |
| `rm_source_state` | WSH | Freshness per source | `(tenant_id, project_id, source)`, `dirty_since`, `computed_at`, `watermark`, `consecutive_failures`. |
| `report_schedule` | PRV (per person: owner) | Owner's schedule. **Visible to its owner only** (and to a tenant administrator through the administrator permission, not through the project). | `owner_user_id`, `owner_participant_id`, `report_kind`, `params jsonb`, `format`, `locale_mode`, `cadence`, `weekday`, `day_of_month`, `local_time`, `time_zone` CHECK = `'Asia/Dubai'`, `next_run_at`, `status` (`active`, `paused`), `pause_reason`. |
| `report_schedule_recipient` | PRV (per person: owner and recipient) | Recipients. **Visible to the schedule's owner and to that recipient (their own row only).** | `schedule_id`, `user_id` (platform user only), unique pair. Max 50 per schedule. |
| `report_run` | PRV (per person: schedule owner) | One run. **Visible to the schedule's owner only.** A recipient sees their delivery, never the run. | `schedule_id`, `scheduled_for`, `status`, `started_at`, `finished_at`, `error_code`, counts of sent and skipped. **UNIQUE `(schedule_id, scheduled_for)`.** |
| `report_delivery` | PRV (per person: recipient and schedule owner) | One recipient of one run, and the recipient's **Reports entry**. **Visible to that recipient and to the schedule's owner.** | `run_id`, `recipient_user_id`, `document_job_id`, `status` (`queued`, `sent`, `skipped_no_access`, `skipped_muted`, `failed`), `reason_code`, `mail_message_ref`. |

**Per-person policies.** Dashboard and report tables are not project-wide records. A table that one person owns (`dashboard_preference`, `report_schedule`, `report_run`) is class PRV and carries `owner_org_id`. Its policies are the PERMISSIVE `tenant_project_scope`, the RESTRICTIVE class policy `prv_owner_org` and, beside it, one RESTRICTIVE per-user policy on the owning user's id from the session, all `TO pm_app`, one condition each and no `OR` (ADR-0005 Amendments 2 and 4). The request context does not set a user id yet (`app.user_id`), so the first of these slices adds it. Each slice also adds a test that fails when its per-user policy is missing, because the table-class rules check only the class policies.

**Open: tables with two audiences.** `dashboard`, `dashboard_share`, `report_schedule_recipient` and `report_delivery` are each readable by one of two people (the owner, or a grantee or recipient). RESTRICTIVE policies are AND-ed and policies never use `OR`, so this shape cannot be written beside a class policy. `prv_owner_org` would also hide a row from a grantee or recipient of another organisation. No existing table class covers these four tables, so their migration waits for a leader ruling. The acceptance rule does not change: a tenant or project member who is neither owner nor named reader reads zero rows, by id or by count.

**No commercial report tables in R1.** R1 has **no commercial (CON) report or schedule template**: every R1 template has `commercialScope: none` (6.1), so every `report_delivery` row is non-CON and the tables above carry no `contract_id`. A schedule that names a template with `commercialScope: contract` is refused with `422 REPORT_SCHEDULE_INVALID` and leaves no row. **R2 follow-up, named now so it is not improvised:** `report_schedule_con` and `report_delivery_con`, each with `contract_id uuid NOT NULL`, the CON restrictive policy (ADR-0005 Amendment 4) **plus** the recipient policy, read through a `security_invoker` `UNION ALL` view over the PRV and CON tables, and with outbox events that carry **ids and status only** (no amount, no contract id of a CON row beyond the row's own id). This keeps a commercial delivery from leaving a row, an event or a notification that a non-party can see.

`rm_*` tables are written only by the recompute job's database role and are read-only for request handlers. The schema registry marks them `readPath: dashboard-query-service`, and a test fails if another module selects from them. The progress series is not stored here: the progress module (PR #75) owns it. A migration for each follows the standards: forward-only, indexed, constrained, with a rollback note (read models can be dropped and rebuilt from source at any time, which is the rollback).

### 7.2 API

All routes follow the API conventions (PR #71) and the leader rulings of 2026-12-07. JSON field names are **camelCase**, matching `@pm/contracts`, and database columns are snake_case. Every project-owned route sits under `/v1/projects/{projectId}/`. The one tenant-scoped route is the portfolio. Lists are cursor-paginated with a hard maximum. Errors are Problem Details (`application/problem+json`) with a stable top-level `code`, and every response carries `X-Request-Id`. **Optimistic concurrency** uses `row_version`: clients send it in `If-Match`, responses carry `rowVersion` and an ETag, there are no version fields in request bodies, and a mismatch is `409 STALE_VERSION`. A missing or hidden id in the **path** is `404 NOT_FOUND`, a missing or hidden id in the **body** (a share grantee, a schedule recipient, a widget id in a layout) is `422 REFERENCE_INVALID`, and an authorisation failure is `403 FORBIDDEN`. `Idempotency-Key` follows the platform store (scope tenant, user and key, 2xx replayed only, `422 IDEMPOTENCY_KEY_REUSED` for a different fingerprint, `409 IDEMPOTENCY_IN_PROGRESS` for a concurrent duplicate). Every handler declares its permission and goes through the policy service (deny by default). Unsafe operations accept an `Idempotency-Key`.

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET /projects/{projectId}/dashboards/default` | `dashboard:view` | The resolved layout: template, minus widgets the viewer cannot see, plus preferences. Returns widget ids and parameters, no data. |
| `GET /projects/{projectId}/widgets/{widgetId}/data` | the widget's own | Returns `{ data, meta }` (3.6). Parameters from the allow-list. One request per widget so each loads, fails and retries on its own. |
| `GET /projects/{projectId}/widgets` | `dashboard:view` | The catalogue of widgets the viewer may add (only those they can see). |
| `PUT /projects/{projectId}/dashboard-preferences` | `dashboard:view` | `If-Match` with `row_version`. |
| `GET/POST /projects/{projectId}/dashboards`, `GET/PUT/DELETE /projects/{projectId}/dashboards/{dashboardId}` | `dashboard:view`, `dashboard:create`, `dashboard:edit` | `If-Match` with `row_version`. |
| `POST /projects/{projectId}/dashboards/{dashboardId}/shares` | `dashboard:share` | Re-checks each grantee. A missing or hidden grantee id is `422 REFERENCE_INVALID`. |
| `GET /portfolio/summary` | `dashboard:view` | Tenant-scoped (3.5 and 7.3). |
| `POST /projects/{projectId}/document-jobs` | `dashboard:export` or `report:export` | ADR-0017. |
| `GET/POST /projects/{projectId}/report-schedules`, `GET/PUT/DELETE .../{scheduleId}` | `report_schedule:view`, `:create`, `:edit` | Validates recipients' eligibility at create and edit and returns the list of recipients who would be skipped. Delete is a soft stop with a retention reason, not a silent removal. |
| `POST /projects/{projectId}/report-schedules/{scheduleId}/runs` | `report_schedule:edit` | "Run now". Rate-limited, and follows the same per-recipient rules. |
| `GET /projects/{projectId}/report-schedules/{scheduleId}/runs` | `report_schedule:view` | Run history with counts and skipped reasons. |
| `GET /projects/{projectId}/report-deliveries` | `dashboard:view` | The caller's own Reports entries only. |
| `GET /projects/{projectId}/calendar` and the feed routes | `calendar:view` | The combined calendar and the `.ics` feed. Section 11 has the full table. |

**Error codes.** Missing or hidden widget, dashboard, schedule or delivery ids in a path are `404 NOT_FOUND`, with no `FOO_NOT_FOUND` variants, and an unknown widget id and a widget the viewer may not see return the same answer, so existence does not leak. New stable codes (added to the catalogue, ENGINEERING_STANDARDS section 5): `DASHBOARD_LIMIT_EXCEEDED` (422), `REPORT_SCHEDULE_INVALID` (422), `REPORT_RECIPIENT_NOT_ELIGIBLE` (422, eligibility has its own code, returned at create and edit with the recipient ids in an `errors` entry), `REPORT_RUN_RATE_LIMITED` (429). Widget parameter errors are `400 VALIDATION_FAILED`. A stale layout write is `409 STALE_VERSION`. `DASHBOARD_CACHE_UNAVAILABLE` is a log code only, and `DASHBOARD_READ_MODEL_STALE` appears only in `meta`.

### 7.3 Portfolio and the project picker

A **portfolio is tenant-scoped.** ADR-0005 allows no database read across tenants, and a guest acts inside one host tenant's context. So `GET /portfolio/summary` returns, for the active tenant, one row per project the viewer is a member of (status, overdue approvals, progress in basis points, safety headline), computed from read models with the viewer's per-project scope. The row set comes from the viewer's memberships, so a project they do not belong to is **absent, not zero**.

The cross-tenant overview that the picker needs (ADR-0011 `/api/auth/tenants`, every project across tenants) is assembled **in the browser**: one portfolio call per tenant, bounded to 10 tenants, never merged on the server. Totals across tenants are not shown in R1. Open question Q-6.

**Hand-off for the web slice (cross-tenant overview).** (1) The list of tenants comes from the existing `/api/auth/tenants` response (ADR-0011), which is built from `tenants_for_identity()`. The overview reuses that list and adds no second source. (2) Inside each tenant the user may hold **two participants on one project** (for example lead and supervision consultant of one organisation). The overview shows both rows, and the participant switcher decides which participant's dashboard, scope and permissions apply, as in PARTIES.md section 3. The portfolio call for a tenant therefore takes the active participant. (3) One tenant failing, slow or timing out **must not blank the page**: each tenant section has its own loading, error (with retry) and empty states, results render as they arrive, and a failed tenant never hides the others. (4) Switching tenant or participant clears the client cache (T-17).

### 7.4 Permissions (exact strings from spec 01)

Used by this design: `dashboard:view` (baseline), `dashboard:create`, `dashboard:edit`, `dashboard:share`, `dashboard:export`, `report:view`, `report:export`, `report_schedule:view`, `report_schedule:create`, `report_schedule:edit`, `hsekpi:view`, `hsekpi:export`, `my_work:read`, `ball_in_court:read`, `notification_pref:edit`, and the per-widget strings in 2.3 (`progress:view`, `rfi:view`, `submittal:view`, `wir:view`, `mir:view`, `ncr:view`, `snag:view`, `ptw:view`, `noc:view`, `man_hours:view`, `document:view`, `meeting:view`, `meeting_action:view`, `labtest:view`, `drawing:view`, `dsr:view`, `approval_step:review`, `org_chart:view`, `blocker:view`, `deviation:view`, `authority_inspection:view`, `approved_sample:view`, `variation:view`, plus the later `contract:view`, `ipc:view`, `subcontract_payment:view`, `variation:view`, `bond:view`, `subcontract:view`, `eot_claim:view`, `po:view`, `budget:view`, `schedule:view`, `closeout:view`, `tc:view`, `green:view`). I checked each against the catalogue on `main` with a script, and all exist (section 9.1 lists the ones that do not).

### 7.5 Audit

`audit_event` holds identifiers and hashes only (spec 01 R-37, threat D-14). Reads of ordinary dashboards are **not** audited one by one (volume, and no S2 to S4 data in R1). These are audited:

| Action | When | Holds |
| --- | --- | --- |
| `dashboard.created`, `dashboard.updated`, `dashboard.deleted`, `dashboard.shared` | Layout changes | ids, version, grantee ids |
| `dashboard.export_requested` | Any export job | job id, template id and version, `scopeKey`, format |
| `report_schedule.created`, `.updated`, `.paused`, `.resumed`, `.deleted` | Schedule changes | ids, cadence, recipient **count** and ids |
| `report_run.completed` | End of a run | run id, counts sent, skipped and failed |
| `report_delivery.skipped` | A recipient is skipped | recipient id and reason code |
| `dashboard.cache_scope_mismatch` | Defence-in-depth check fails (4.2) | ids only, at `error` level |

When a CON widget reads S2 values (R2), every view of an S2 export is logged as spec 01 section 3.5 requires.

### 7.6 Observability and troubleshooting

- **Logs:** structured, with request id, tenant id, project id, widget id, `source`, `routerReason`, `scopeKey` (a hash, not the scope), `durationMs`, error `code` and `cause`. No record titles, names or amounts.
- **Metrics:** RED per widget and per route. `dashboard_cache_hit_ratio`, `dashboard_rm_staleness_seconds{source}` (alert when over 5 minutes), `dashboard_recompute_duration_seconds`, `dashboard_recompute_failures_total`, `dashboard_rm_drift_total`, `report_run_lateness_seconds`, `report_delivery_skipped_total{reason}`.
- **Drift check:** a nightly job picks sampled `(project, scope)` pairs, computes the live answer and the read-model answer, and increments `dashboard_rm_drift_total` on a difference. The alert threshold is zero. It repairs by forcing a recompute.
- **"This number looks wrong" runbook:** (1) read `meta` on the widget response: `source`, `routerReason`, `computedAt`, `staleness`. (2) If `staleness` is `stale`, check `rm_source_state` for the source and the recompute job's last error. (3) Re-run the same request with `?nocache=1` (support role only) to separate a cache fault from a data fault. (4) Compare with the live path by forcing the router (`routerReason` override in the integration test harness, not in production). (5) Reproduce as a failing test in the oracle harness (10.2).

## 8. Threat summary (STRIDE)

| Threat | Where | Control |
| --- | --- | --- |
| **I**nformation disclosure across parties: an aggregate, total, ratio or rank includes another party's records (T-02) | Every widget, export, email | Scope descriptor in every query, grouping rule, no unscoped totals, CON by `contractIds`, oracle and metamorphic tests (10.2). |
| **I**nformation disclosure through a cache keyed too coarsely (T-17) | Valkey, browser | Scope-derived key, completeness test, restricted (A8) parts never under a shared key, tenant in every key, `no-store`, client cache cleared on switch. |
| **I**nformation disclosure through exports and email (T-30, T-18) | Document jobs, email | Requester or recipient scope, no widening by schedules, S0-only email through the ADR-0015 planner, link not attachment, no presigned URL in mail, hostile-fixture test. |
| **I**nformation disclosure through existence: a project or widget probed by id | Routes | `404 NOT_FOUND` for unknown and forbidden alike, absent not zero in portfolio. |
| **T**ampering with exports by formula injection (T-41) | Excel and CSV | `ExportWriter` only, string cells, injection corpus test. |
| **E**levation through a schedule: the owner's scope used to serve a wider audience (T-16) | Schedule runs | Owner and recipients re-checked at run time, each render under the recipient's scope, skip not reduce. |
| **D**enial of service through heavy aggregates or mass schedules | API, workers | Read models for scanning aggregates, per-tenant concurrency limits, daily minimum, 50-recipient cap, bounded cache, debounce. |
| **R**epudiation of who exported or scheduled | Audit | `dashboard.export_requested`, `report_schedule.*` events. |
| **S**poofing of the recipient identity in an email | Email | Platform users only (deliberate, no free addresses), link requires sign-in. |

## 9. Catalogue requests, spec changes and open points

### 9.1 Catalogue requests (permission strings and widget ids)

> **Landed in P-CAT.** Every request below was decided in the permission catalogue PR (branch `claude/p3-permission-catalogue`, spec 01 sections 3.3 to 3.4): accepted, accepted with a corrected name, rejected, or left as an open question. The decision table is in that PR's description. Build against the catalogue, not against this list.

All permission strings the dashboards need already exist in the spec 01 catalogue, **except** the calendar and delivery strings of item 5 **and one more**: W35 needs a view permission for the blocker register, which spec 01 U-38 creates. `blocker:view` is the working name (it is the request CR-5 in PR #79). The other strings the new widgets use are **defined by their own designs and are listed here so the spec 01 catalogue edit takes them in one pass**: `org_chart:view` (staff documents design, PR #93, granted to every login party in the baseline), `approved_sample:view` (material samples design, PR #94), `deviation:view` (variations and deviations design, PR #83), `authority_inspection:view` (authority approvals and inspections design, PR #96). `variation:view` and `minutes:view` already exist in the catalogue. Nothing else is requested as a new string. The requests are these:

1. **PARTIES.md section 3:** add widgets W35 to W46 (2.3), and split W34 into its R1 and R4 variants. W16, W25, W26 and W31 are unused ids and are left alone.
2. **PARTIES.md section 2.2:** add W03 to the `cost_consultant` default widgets (2.4).
3. **Spec 01 section 3.4.1:** confirm that hide, reorder and date-range preferences sit under baseline `dashboard:view` and that `dashboard:create` and `dashboard:edit` cover named dashboards and adding widgets (2.5, Q-1). If the leader prefers a distinct string, the candidate is `dashboard_preference:edit`, which this design avoids so that no ceiling changes.
4. **Spec 01 section 9:** add the R1 exports `report.hse_kpi` and the template ids in 6.1 to the outputs table so ADR-0017 and this design agree.
5. **New permission strings for spec 01 section 3.3:** `calendar:view` (baseline for every R1 login party, used by the calendar, W38 and the feed), and `delivery:view`, `delivery:create`, `delivery:edit`, `site_stock:view`, `site_stock:issue` and `site_stock:adjust` (`docs/design/deliveries-and-site-stock.md` section 4).

### 9.2 What this design asks of other designs

- **ADR-0013:** a thin event per source that moves a status (`rfi.status_changed`, `submittal.status_changed`, `wir.status_changed`, `ncr.status_changed`, `snag.status_changed`, `dsr.locked`, `delay_event.logged` and similar). The integration map already lists most. The dirty-mark consumer subscribes to them by exact version.
- **ADR-0015:** accept the registered type `01.report_delivery_ready` (class `outcome`, S0-only `paramsSchema`, planner-raised, in-app first) and its hostile-fixture test (6.4).
- **Progress module (PR #75):** public reads for the overview, series, milestones and alerts, returning data already filtered by the viewer's scope, with the read names confirmed in S4. Dashboards add no progress read model.
- **Other designs' ports:** `OrgChart` (PR #93, `GET /v1/projects/{projectId}/org-chart`), `LatestMinutes.get` (design 03 meetings, 2.7a), the variations and deviations ports (PR #83), authority inspections (design 04 quality 2.5.1 and PR #96) and `ApprovedSamples` (PR #94). Each returns data already filtered by the viewer's scope. Method names are those of each design and are confirmed in the slice that builds the widget, because several of those designs are not on `main` yet.
- **Progress module (PR #75):** `delaysByParty`, with the canonical cause set. **Blocker register:** `Blockers.summary` by cause class (`byCauseClass`). The merged blocker design returns `byBlockingOrg`, so `byCauseClass` is a request to add.
- **Spec 01 blocker register (U-38, PR #79):** the `Blockers` port (`summary`, `list`, `canView`), the permission `blocker:view` and the event `blocker.status_changed.v1`.
- **ADR-0017:** register the templates in 6.1 and accept the `ReportDataset` contract in 6.1. `packages/charts` becomes a dependency of `packages/doc-templates`.
- **Calendar sources (section 11):** design 03 (meetings), design 04 (WIR, MIR and slots), the authority inspections design and the tender design each expose `CalendarSource.list(tx, { from, to })`, filtered by the policy service for the viewer. Design 03 keeps `GET /v1/me/meetings` and its `invitation.ics`.
- **Deliveries and site stock (section 2.3, W46):** `docs/design/deliveries-and-site-stock.md` exposes the list reads that W46 and W39 consume.
- **Policy service:** expose a `ScopeDescriptor` with the fields in 3.2 and a `policyVersion`. The descriptor type is the single source for the cache key.
- **Each owning module** (specs 02, 03, 04, 06): expose a stats port (grouped counts for its record kinds) and, for the live class, a read interface for its lists. This is part of each module's own slice definition of done.

### 9.3 Spec changes needed

| Spec | Change | Why |
| --- | --- | --- |
| 01 section 9 | R1 output list as in 9.1 item 4. | Consistency. |
| 04 (handover) and 02 (NOC) | Mark which authority certificates and NOCs are handover prerequisites, so the R1 variant of W34 can list them under `noc:view`. | W34. |

### 9.4 Open questions

| ID | Question | Default in this design |
| --- | --- | --- |
| Q-1 | Is the split (preferences under `dashboard:view`, named dashboards and added widgets under create and edit) the intended reading of the ceilings, given that subcontractors and consultants have no `dashboard:create` or `dashboard:edit`? | Yes. Every party gets personalisation, none gets a permission outside its ceiling. |
| Q-2 | Owner: do cost consultants need W03 on their default dashboard? | Yes, proposed. |
| Q-3 | Owner: L-041 asks for material deliveries and **site inventory** on the role dashboard. | **Resolved by the owner's R1 sign-off (L-052) and the leader's ruling:** R1 has the delivery log and a quantity-only site stock (`docs/design/deliveries-and-site-stock.md`, W46). Full inventory stays R3. |
| Q-4 | Where does "blocking issue" live? | **Resolved by the leader ruling:** the spec 01 blocker register (U-38) owns it, and W35 consumes the `Blockers` port. Open only for the permission name (`blocker:view`, CR-5). |
| Q-5 | Delay-alert thresholds and the milestone-slip rule. | **Resolved by the leader ruling:** owned by the progress module (PR #75 section 4.2). Dashboards only display the alerts. |
| Q-6 | Cross-tenant portfolio: is a browser-side fan-out of per-tenant calls acceptable, with no server-side merge and no cross-tenant totals? | Yes. |
| Q-7 | Do government clients expect PDF attachments in scheduled emails? It would need a change to the ADR-0015 channel port. | No attachment. Link only. |
| Q-13 | Are counts of visible records S0? Spec 01 section 3.5 says S0 is "titles, statuses, dates". | No counts in email unless a tenant opts in (`reportEmailIncludesCounts`, default off). |
| Q-8 | Should an Arabic time axis run right to left? Needs an Arabic reviewer. | Follow the document direction, one prop to change. |
| Q-9 | Is "read model within 60 s of the event" an acceptable freshness for dashboards? Spec 01 sets targets for notifications (5 s) but none for dashboards. | 60 s, with the age always shown. |
| Q-10 | Separate Valkey instance for the dashboard cache in client production (eviction allowed), versus the `noeviction` queue instance. | Separate. Follow-up for ADR-0012 and ADR-0013. |
| Q-11 | Handover countdown: calendar or working days, and who owns the date. | **Resolved by the leader ruling:** PR #75 section 4.4 owns the handover milestone, shows both calendar and working days, and stops the count when the taking-over certificate is certified. |
| Q-12 | Can record-only parties (authority, bank) receive a scheduled report as a read-only email recipient later? | No in R1. They have no login, so access cannot be checked. |

## 10. Slice plan

Slices are small, single-purpose PRs (ENGINEERING_STANDARDS section 12). Each depends on the named earlier slices. Because the module data does not exist yet, **widgets ship in the slices of the modules that own them**: the framework ships with two proof widgets and a fixture module, and every later module slice adds its provider and widget as part of its own definition of done.

### 10.1 Slices

| Slice | Scope | Depends on | Tests |
| --- | --- | --- | --- |
| **S0 Contracts** | `packages/contracts/src/dashboards`: `WidgetDefinition`, `ReportDataset`, `ScopeDescriptor` type, widget registry with startup validation and the catalogue lint (every permission string exists, every result field annotated, no unscoped totals). | policy service types | Unit: registry rejects duplicate id, unknown permission, unannotated field, `total*` field. |
| **S1 Query service and cache** | `DashboardQueryService`, live path, `CacheKey` builder, scope key, single-flight, `meta`, routes `GET .../dashboards/default` and `.../widgets/{id}/data`, error codes. Proof widgets W01 and W02 over a fixture provider. | S0, policy service, ADR-0015 read interface | Integration (Testcontainers): tenant isolation, `404 NOT_FOUND` parity, scope-key completeness (AL-3), cache cross-contamination, Valkey-down path. |
| **S2 Read-model engine** | `rm_*` tables (status rollup and daily counts only: no progress series, no CON rollup), dirty-mark consumer, debounced recompute job, stats port contract, router, `rm_source_state`, staleness, drift check. First source: a fixture stats port. | S1, ADR-0013 outbox | Integration: recompute equals live (differential), router reasons, idempotent recompute, stale and failed states, **measurement repeated in CI with `EXPLAIN (ANALYZE, BUFFERS)`**, fitness test for the new tables. |
| **S3 Charts and widget frame** | `packages/charts` (line, area, S-curve, bar, axes, legend), accessible figure with table, widget grid with tiles, tables, lists, staleness UI, loading, empty and error states, lazy chunk. | S0 | Unit: geometry. Golden SVG en and ar. Axe on the route. Bundle budget for the lazy chunk. Keyboard pass. |
| **S4 Templates and preferences** | The ten party templates, landing rule, `dashboard_preference` and `dashboard` tables and routes, limits, project picker hand-off. | S1, S3 | Integration: landing rule per party type and permission set, limits, version conflict. Playwright: each login party sees only its widgets. |
| **S5 Portfolio** | `GET /portfolio/summary`, browser fan-out per tenant, per-tenant error states, participant switching. | S2, S4, ADR-0011 | Integration: absent-not-zero (AL-8). Playwright: one tenant failing leaves the others visible. Load: 10 projects within budget. |
| **S6 Exports** | Template registration, `ReportDataset` assembler, `dashboard.snapshot` and report templates, ExportWriter sheets, scope statement. | S1, ADR-0017 S1 to S3 | Audience test: export equals the viewer's own screen. Injection corpus (ST-15). PDF text and cell scan for forbidden sentinels. |
| **S7 Schedules** | Schedule tables and routes, ticker, run consumer, `report_delivery` and the Reports list, the registered notification type and its planner path (in-app first, email by preference), run history UI. | S6, ADR-0015 | Integration: idempotent runs, skip rules, owner re-check, missed-run rule, Asia/Dubai boundaries (midnight, 20:00 UTC), quiet-hours deferral, S0-only email body, hostile-fixture test (AL-7). |
| **S8 Hardening** | Full aggregate-leak suite across every widget in the registry, mutation checks, load test, drift alert, runbook. Gate for the R1 exit (Phase 6). | S1 to S7 and the R1 module providers | See 10.2. |
| **S9 Calendar** | Section 11.7: slices C1 to C5 (sources, feed, web, hardening). | S1, S3, the source designs | AL-11, AL-12 |
| **Per-module** | Each module's provider and widgets (W05 to W11, W19, W22 and others) with its own oracle test row. W03, W36 and W37 are thin consumers of the progress module's reads (PR #75). W35 is a thin consumer of the `Blockers` port. | the module's slices | Each widget appears in the leak suite the day it merges. |

### 10.2 The aggregate-leak suite (merge gate)

This is the test that proves a viewer never counts what they cannot see. It runs in CI against real PostgreSQL and Valkey.

**Fixture.** One tenant, one project, with the R1 viewer participants (developer, PMC, cost consultant, lead consultant, supervision consultant, main contractor) and three record-only subcontractors (one nominated, domestic A and domestic B) whose records the main contractor holds (L-061). Where a test below signs in as a subcontractor, it signs in as the main contractor filtering by that subcontractor. Records are seeded so that **each party owns a distinct sentinel count** (for example domestic B owns exactly 7 open RFIs and 3 delay events, and no other party's count equals 7). The fixture adds: restricted (A8) records with an access list; a record in a location outside a foreman's A4 subtree; records in another discipline; a second tenant with the same shapes; and, **from R1**, a main-contract variation with a visible amount and a domestic subcontract (with its own variation) priced at a sentinel amount (1 234 567.89) with a sentinel organisation name.

| Test | What it asserts |
| --- | --- |
| **AL-1 Oracle** | For every viewer × every widget in the registry × every path (live, read model, cache hit, JSON export, XLSX cell scan, PDF text extraction, email body, portfolio): the result equals a **brute-force oracle** that loads every record and keeps those for which the policy service's per-record `canView` is true, then aggregates in test code. The oracle shares no SQL with production. |
| **AL-2 Metamorphic** | Inserting, changing or deleting a record **outside** a viewer's scope leaves every one of that viewer's responses, ETags, cache entries and files **byte-identical**. This catches leaks through totals, ranks and "of N" figures that an oracle comparison could miss. |
| **AL-3 Cache** | Warm the cache as viewer X, request as viewer Y of the same tenant and project with a different scope, and assert Y gets the oracle answer. Same-scope users share a key (hit). Mutating any field of the `ScopeDescriptor` changes the key (completeness). A tenant switch never serves another tenant's entry. **Restricted records:** two viewers with the **same descriptor and different A8 access lists** each get the oracle answer, neither sees the other's restricted records or counts, the shared cached part is byte-identical for both, and the restricted part is never stored under the shared key. A widget that declares `a8: none` over a source that has restricted fixture rows fails the registry test. |
| **AL-4 Router property test** | Random scope descriptors and random data (property-based, as the standards ask for permission rules): the router's answer equals the oracle, an A4 or restricted-records scope never takes the read-model path, and an unknown field fails closed to live. |
| **AL-5 Isolation** | Forced RLS on every `rm_*` table, the table-class registry and fitness test cover them, a second tenant's rows are never visible, and a request with no tenant bound fails. |
| **AL-6 Mutation checks** | The reviewer mutates the implementation and the suite must fail for each mutant: drop the `owner_org` or `assigned_org` predicate, remove a field from the scope key, remove the A4 routing rule so an A4 viewer reads the rollup, widen `scope.contractIds` to all contracts, drop the restricted-record exclusion from the rollup, cache the restricted part under the shared key, swap the recipient's scope for the owner's in a schedule render. A surviving mutant blocks the PR. |
| **AL-7 Schedules** | An owner who has access and a recipient who does not: the recipient gets **no Reports entry, no notification, no count increment, no digest line and no email**, a `skipped_no_access` row exists, and the owner sees the reason (hostile-fixture test, as in ADR-0015). A recipient who loses access between create and run is skipped. A commercial report for a consultant produces nothing for them. The email body has the S0 fields only (title, period, generated time, link), no figure unless the tenant opted in, no attachment and no presigned URL. Email for a recipient in quiet hours is deferred, and the Reports entry and in-app notification are immediate. **Commercial delivery (acceptance case):** in R1, a schedule or delivery on a `commercialScope: contract` template is refused and leaves **no row, no outbox event and no notification**. From the R2 follow-up tables (7.1), a commercial delivery to a party leaves **no `report_delivery_con` row, no row in the `UNION ALL` view, no event payload beyond ids and status, no notification, no digest line, no SSE signal and no email** that a non-party (consultant, PMC or client without a contract role) can see by id, by count or by listing. **Per-person policies:** a project member who is neither owner nor recipient reads zero `report_*` and `dashboard*` rows, by id and by count. |
| **AL-8 Existence** | An unauthorised widget id, an unknown id and a project the user is not in give the **same `404 NOT_FOUND`** status, body shape and headers (this holds only because there are no per-resource not-found codes). A missing body id is `422 REFERENCE_INVALID` with the same shape for missing and hidden. The portfolio omits unseen projects. |
| **AL-9 Export injection** | The OWASP payload corpus in a record title comes out inert in every dashboard Excel and CSV (ST-15). |
| **AL-10 no variation money (starts in R1)** | Sign in as the client, PMC, cost consultant, lead consultant and main contractor. Request every dashboard, export, schedule delivery and portfolio. No variation amount exists in the data or appears in any response. A seeded subcontract sentinel amount and organisation name, and anything derived from them, reach nobody outside the main contractor (PARTIES.md R-65 test idea). The subcontractor delay **does** appear, with days and impact and no amount (L-039). |
| **AL-11 Calendar** | Section 11 and AC-U44-1, -4: the calendar event set equals a brute-force oracle for every viewer, kind and mode, and outside changes leave it byte-identical. |
| **AL-12 Feed** | Section 11.5 and AC-U44-6 to -8: revoked, expired, rotated, malformed and cross-tenant tokens all return the same `404`. The raw token is never stored or logged. A feed principal reaches no other route. |
| **AL-13 Deliveries and stock** | `docs/design/deliveries-and-site-stock.md` AC-U51-3: W46 and the delivery and stock routes equal the oracle per viewer. A subcontractor never sees another holder's rows or totals. No response carries a price field. |

### 10.3 Other gates

- **Performance:** each read widget p95 under 300 ms (spec 01 NFR), the landing page LCP at most 2.5 s on the mid-range 4G profile, INP at most 200 ms, CLS at most 0.1, and the dashboard chunk within its budget.
- **Accessibility:** axe on the dashboard and portfolio routes, a manual keyboard pass, every chart with a summary and a table.
- **Time:** all date logic uses an injected clock. A test pins `Asia/Dubai` boundaries (a schedule at 00:30 local runs at 20:30 UTC the day before).
- **Docs and handover:** the module README, the OpenAPI contract, and the error-code catalogue are updated in the same PRs.

### 10.4 Later (not in R1)

- **R2 BI and OData (U-10).** The read models become the OData entity sets, served through the same `DashboardQueryService` and `ScopeDescriptor`, so the BI feed cannot see more than the dashboard. It needs its own ADR (authentication for a BI client, paging, row limits).
- **R2 commercial widgets** (W13, W14, W17, W18, W20, W30; W15 is already in R1 for main-contract variations), computed per contract at read time under the viewer's participant (no CON read model, no new FORCE RLS exception), after ADR-0005 Amendment 4 is on `main`, and the `nsc_client_visibility` setting once the owner rules.
- **R2 schedules.** W04 (programme health, `schedule:view`) reads the locked baseline through the progress module's reads. W03, W36 and W37 do not change.
- **R3 PO, goods received and valued stock widgets** (`grn`, `stock`, W20) build on the R1 delivery log and W46 (`docs/design/deliveries-and-site-stock.md` section 9.2).
- **R3 tenant-authored dashboards** and **native Excel charts** if customers ask.

## 11. The combined calendar (U-44)

U-44 asks for one calendar of "inspections and meetings I am in". This section owns the screen, the query and the `.ics` feed. The sources own their data and their invitations.

### 11.1 Decisions

| ID | Decision |
| --- | --- |
| CAL-1 | The calendar is a **read model built at request time over ports**. It stores no copy of any event. Each source module exposes `CalendarSource.list(tx, { from, to })`, which returns events already filtered by the policy service for the viewer. The calendar merges, sorts and truncates. A stored copy would mix classes (GRT meetings, WSH inspections, TND tenders) in one table and break R9, so none exists. |
| CAL-2 | The filter is applied **by the policy service inside each source**, never by the client. The client may only hide a kind it was already sent (a display toggle). |
| CAL-3 | **`mine`** (the default) is every event where the user is **named on the record** (requester, inspector, invitee, chair, host, attendee, bidder), **plus** every event whose **current workflow step is assigned to the viewer**, meaning the engine's current assignee set **resolved for the viewer's own organisation and scope** (ADR-0014 ball-in-court, read through the policy service). A role held in an organisation the record does not involve never matches. The view **`visible`** adds events whose record the viewer can read but that are not `mine`. **Every `mine` event is also `canView`**, so `mine` is (named OR step assignee) AND `canView`. For booking slots, only **involved parties** see a requested or proposed slot. Everyone else, a step assignee included, sees the **confirmed** time only (AC-U44-5). An event the viewer fails `canView` for is never returned. |
| CAL-4 | Day, week and month views are one query over a date window. The window is capped (11.3). |
| CAL-5 | Each user may have one **`.ics` feed**. Its URL carries a revocable token. The route is GET-only, the token is stored hashed, and it expires (11.5). |
| CAL-6 | An event time comes from the source's own authoritative field. The calendar never edits a source. Rescheduling happens in the source and flows to the invite file and the feed. |

### 11.2 Sources

| Kind | Source | Time field | `mine` ((named, or the open step is assigned to the viewer) and readable) | Also in `visible` |
| --- | --- | --- | --- | --- |
| `meeting` | Design 03 meetings (`GET /v1/me/meetings` is the existing read) | `scheduled_at`, duration | Invitees, attendees, tagged parties and the chair. A meeting has no workflow step for a role, so named only | Nobody else. Meetings are GRT: an uninvited reader has no grant, so `visible` adds nothing. |
| `inspection` (WIR) | Design 04 `inspection_requests` and `inspection_slots` | The confirmed slot. While not yet confirmed, the requested or proposed slot, for involved parties only | The requester and the named inspector, **and the viewer the open step is assigned to, resolved for the viewer's own organisation and scope** (for example the resident engineer of the inspecting organisation for a WIR awaiting inspection). An inspector of an uninvolved organisation is not an assignee | Involved organisations' managers see the booking. The client side sees only the **confirmed** time, as design 04 decides (booking detail stays with involved parties) |
| `material_inspection` (MIR) | Same tables, `kind = material` | Same | Same | Same |
| `authority_inspection` | `docs/design/authority-approvals-and-inspections.md` §2.6 | `scheduled_start`, `scheduled_end` | The visit host and the named attendees (no engine step, so named only) | Consultant-class and developer-class roles and the host's project roles (they view every visit) |
| `tender_deadline` | `docs/design/tender.md` §4.7 | `clarification_deadline`, `bid_deadline`, and the pre-bid meeting of `tender_meetings` | The tender runner and, for a `main_contract` or `mep_contract` tender, its invited bidders. A company invited to a `subcontract` tender has no user and no feed (L-061). A bidder or `tender_guest` is served as `pm_bidder` (`SET LOCAL ROLE`), sees only its **own tender's** deadlines and never a bidder list | Tender members only. TND class, so nobody else |

Deliveries are not a calendar source in R1 (deliveries design, DS-Q3).

### 11.3 Query and API

All routes follow the API conventions (R1 to R6). The project route is under `/v1/projects/{projectId}`.

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET /projects/{projectId}/calendar?from&to&view&include&kinds` | `calendar:view` | `from` and `to` are Asia/Dubai dates. `view` is `day` (1 day), `week` (7) or `month` (at most 42 days, the six-week grid). `include` is `mine` (default) or `visible`. `kinds` narrows the list. A window over the cap is `422 CALENDAR_WINDOW_TOO_LARGE`. At most 500 events per response, cursor-paginated. |
| `GET /me/calendar?from&to&view` | `calendar:view` | The caller's events across every project of the **active tenant**, `mine` only, bounded to 20 projects. The cross-tenant overview is built in the browser, as for the portfolio (7.3). |
| `GET /projects/{projectId}/calendar/events/{kind}.{id}/invitation.ics` | the source's own view permission | A single-event iCalendar file for any kind. Meetings keep their own route (design 03) and the same `UID`. |
| `POST`, `DELETE /me/calendar-feed` | `calendar:view` | Create or rotate the feed token, and revoke it (11.5). The raw URL is returned once. |
| `GET /calendar-feeds/{token}.ics` | the token | The feed (11.5). GET and HEAD only. |

An event looks like this (camelCase):

```json
{
  "kind": "inspection",
  "sourceId": "…",
  "title": "WIR-LH-204 MEP ceiling void, L7 to L9",
  "startsAt": "2026-12-09T05:00:00Z",
  "endsAt": "2026-12-09T06:00:00Z",
  "status": "scheduled",
  "named": true,
  "href": "/projects/…/inspection-requests/…"
}
```

It carries no attendee list and no minutes. The detail screen of the source shows those under the source's own policy. `named` says whether the viewer is named on the event, so the screen can mark "I am in this".

**Performance.** Each source runs one indexed query on `(project_id, starts_at)` for the window. The calendar is not cached, because the answer is per viewer and may depend on restricted records (DB-7). The budget is p95 under 300 ms for a month window.

### 11.4 Invite files, rescheduling and reminders

- Every event has a stable `UID` (`<kind>-<sourceId>@<tenant host>`) and a `SEQUENCE` that the source increments on each reschedule. A cancellation sets `STATUS:CANCELLED` and `METHOD:CANCEL`.
- **Rescheduling** happens in the source (a meeting moves, a slot is confirmed or proposed again). The source raises its notification through the ADR-0015 planner to the people named, and the next `.ics` download or feed fetch carries the new time and the higher `SEQUENCE`. The calendar sends no notification of its own.
- **Slot proposals** are design 04's booking flow. The calendar shows the proposed slot to the requester and the inspector, marked `proposed`.
- **Reminders** come from the source modules (design 03 gives the chair a 24-hour work item). The feed adds a display alarm 30 minutes before each event (`VALARM`), which the user's calendar app fires. The platform sends no new reminder in R1.
- **Free-slot overlay** for inspection booking (showing when an inspector is free) is not in R1. It would expose another party's bookings and needs its own availability rule. Open point CAL-Q1.

### 11.5 The `.ics` feed

A calendar app cannot sign in, so the feed authenticates by a token in the URL. The controls:

| Control | Rule |
| --- | --- |
| Token | `<tenantId>.<secret>`, the same format as invitation tokens (`InvitationTokens`). The secret is 32 random bytes in base64url. **Only its SHA-256 is stored** (`token_hash`, unique). The raw URL is shown once at creation. |
| Parse | The path segment is `<tenantId>.<secret>.ics`. The server **strips the trailing `.ics`**, then **splits on the first dot**: the part before is the tenant id (a UUID, which has no dot) and the rest is the secret (base64url has no dot). Anything that does not parse the same way (no dot, bad UUID, empty secret, wrong suffix) takes the same constant-time path to the same `404`. |
| Lookup | The server parses the tenant id, opens `withTenant` for it, and looks the hash up under that tenant's RLS, so no cross-tenant read exists. The lookup runs through the definer `calendar_feed_resolve(token_hash)` that follows R10: owned by the NOLOGIN role **`pm_calendar_feed`**, with a policy on `calendar_feed_token` **`TO pm_calendar_feed`** carrying only the tenant predicate, pinned `search_path`, no tenant argument, `EXECUTE` revoked from PUBLIC and granted to `pm_app` only, and listed in the fitness registry with mutation tests (the role, the policy and the function are three separate entries). `calendar_feed_token` is class PRV (visible to its owner). That policy keys on the signed-in user, which does not exist on this unauthenticated route, so the PRV owner policy is **not** what serves the lookup: the definer policy `TO pm_calendar_feed` is a **second, separate policy for that role only**, and the PRV owner policy stays for `pm_app`. Neither policy uses OR, and the fitness test registers the table with both. It is not an exception to FORCE RLS. |
| Constant time | A malformed, unknown, expired and revoked token do the same work and return the same `404 NOT_FOUND` (`timingSafeEqual` on the hash). |
| Revocable | `DELETE /me/calendar-feed` revokes it at once. Creating a new token **rotates**: the old token dies. One active token per user and tenant. |
| Expires | **90 days by default**, renewable from the UI (rotation, which issues a new URL). A tenant may set up to 365. A used or expired token is never extended by a sweeper, because `expires_at` is checked on every fetch. |
| GET-only | The route accepts GET and HEAD, and any other method is `405`. The token authorises only this route. It starts no session, sets no cookie and reaches no other API (a feed principal can call `CalendarService` and nothing else). |
| Scope | Every fetch runs the same sources under the **user's current** scope, so a user who loses access sees those events vanish at the next fetch. A deactivated user, a removed participant or an unlinked identity makes the token return `404`. |
| Content | **S0 only**, and **generic by default**: the title is the kind plus the reference, for example "Meeting MOM-LH-WPM-015" or "Inspection WIR-LH-204", with start, end, status and a link back. **Full record titles are a per-user opt-in** (`POST /me/calendar-feed` with `fullTitles: true`) behind a warning that the file leaves the platform and is synced to third-party calendars. No attendees, no minutes, no description, no location text beyond the room name. The `UID` and the link back carry record ids: this is safe because RLS answers 404 to anyone who cannot read the record, so an id alone reveals nothing. |
| Window | 30 days back to 90 days ahead, at most 1,000 events. Cancelled events stay for 14 days so clients remove them. |
| Transport | `Referrer-Policy: no-referrer`, `Cache-Control: private, max-age=0, must-revalidate`, an ETag with `If-None-Match` (`304`), HTTPS only. The route is declared with **`secretPath: true`**, defined in `docs/api/conventions.md` §11.0. The flag makes the request serializer, the 404 handler, `securityEvent` and telemetry span names log the **route template** (`/calendar-feeds/:token.ics`) and never the concrete path, so the token does not reach an application log. The test `secret-path.canary.test.ts` proves a canary token reaches no sink. **Residual risk:** edge proxies and platform logs (Caddy, the load balancer, Render) keep raw URLs unless their own config redacts the path, so a token can live in those logs until it expires or is rotated. The short default expiry and rotation limit that exposure. |
| Abuse | 60 fetches per token per hour, then `429`. A **per-IP limit for unknown tokens** (default 20 per minute, then `429`) stops guessing, and does not reveal whether a token exists. Refusals log through `securityEvent`. |
| Audit | `calendar_feed.created`, `.rotated`, `.revoked` with ids only. A fetch is not audited per call. The table keeps `last_fetched_at` and a count, which the user sees ("last fetched yesterday"). |

Table `calendar_feed_token` (PRV, per person: visible to its owner only): `user_id`, `token_hash`, `created_at`, `expires_at`, `revoked_at` NULL, `last_fetched_at` NULL, `fetch_count`. It carries no project id, because a feed spans the user's projects in the tenant.

### 11.6 Threats

| Threat | Control |
| --- | --- |
| A viewer sees an event they may not | Source-side policy filter, no stored copy, leak test AL-11 |
| A leaked feed URL | Revocable, expiring, S0-only, GET-only, rate-limited, shown once |
| Token in a log or a Referer | `secretPath: true` route-template logging (`docs/api/conventions.md` §11.0), `no-referrer`. Edge and platform logs are a residual risk (11.5). **ADR-0018 follow-up:** the observability ADR gains the `secretPath` route flag and its test |
| Token guessing | 256-bit secret, constant-time path, rate limit |
| Feed shows a deactivated user's events | Scope re-checked on every fetch, token refused when the user is inactive |
| Calendar becomes a way to learn another party's bookings | No free-slot overlay in R1, booking detail stays with involved parties (design 04) |

### 11.7 Slices

| Slice | Scope | Depends on |
| --- | --- | --- |
| **C1** | `CalendarSource` contract, the merge service, `GET .../calendar`, window caps, error code. Proof source: meetings. | S1, design 03 S5 |
| **C2** | Sources for WIR and MIR, authority inspections and tender deadlines, `visible` mode, single-event `.ics`. | C1, design 04 S2 and S4, the authority design, the tender design |
| **C3** | Feed token table, definer lookup, feed route, rotation, revocation, rate limit, log redaction. | C1, ADR-0011 |
| **C4** | Web: day, week and month views, phone-first agenda list, kind toggles, "I am in this" mark, feed management screen. W38 reads the same service. | C1, C2 |
| **C5** | Hardening: AL-11 and AL-12, feed tests, mutation checks. | C1 to C4 |

### 11.8 Demo data (seed records for the seed worker)

The seed is `docs/design/demo-seed/04-operations.yaml` and `08-provisional-approvals.yaml`. This design does not edit them. Subcontractor personas in the records below stop signing in under L-061, and the record-only slice moves their parts to main contractor personas. Persona: Ibrahim Novak (`u-ibrahim`, resident engineer). The seed worker confirms that the `inspections` steps are assigned to the resident engineer role in the seed's workflow data. He is named on the 3 weekly meetings (`mtg-013`, `mtg-014`, `mtg-015`) and on the authority visit `ai-002` (day `-4`). He is **not named** on the WIRs (`u-dina` requests, `u-salma` inspects), but he holds the resident engineer role, so he sees the WIRs whose open step is assigned to that role, and `mir-301`. These records make the upcoming weeks full and show the privacy rule:

| Add | Fields |
| --- | --- |
| Meeting `mtg-016` | Title "CCTV coordination with the ceilings subcontractor", status `scheduled`, scheduled day `+3`, chair `u-tomas`, attendees `u-tomas`, `u-dina`, `u-faris`. **`u-ibrahim` is not an attendee.** It shows in Tomas's calendar and not in Ibrahim's. |
| MIR `mir-301` | Already listed by the deliveries design: scheduled day `+1`, requested by `u-dina`, inspector `u-salma`. |
| Open tender `tnd-002` | A second tender, "Landscape and external works package", `kind: subcontract` under the main contract `con-main` (tender design D2, sections 2.3 and 4.2), `status: issued`, clarification deadline day `+7`, bid deadline day `+14`. Employer and running company are `gc-ironbark`, and the runner is `u-faris`. Three fictional landscape firms are invited by name, with no login (L-061). It is in the `open_tenders` list of `27-provisional-calendar.yaml`, with `mtg-016`. The client, the PMC and the consultants never learn that it exists, so it never appears in Ibrahim's calendar. **Do not add a future authority inspection**: the demo assistant answers "no authority inspection next week" (`10-provisional-assistant.yaml`) and `check_demo_seed.py` tests it. |
| Checker rules | Every calendar-visible record has a day offset. `mtg-016` has no attendee in the supervision consultant company. Every `wir` with status `scheduled` has a day. |

Demo story: Ibrahim opens the month view. He sees the upcoming meeting `mtg-015` (day `+5`), the WIRs awaiting the resident engineer (`wir-204` day `+2`, `wir-205` day `+6`, and `wir-206`, which has no slot yet and is listed unscheduled) and the MIR `mir-301` (day `+1`), and, going back a week, the failed fire alarm inspection `ai-002`, colour-coded by kind. The closed WIRs appear only in the `visible` view. He does not see `mtg-016`. Neither he, the client nor any other consultant learns that the landscape tender exists. He creates his feed URL, and the presenter pastes it into a calendar app. Tomas signs in and sees `mtg-016` and the past visit `ai-002`, which Tomas attended, and no visit or WIR that others booked.

### 11.9 Open points

| ID | Question | Default |
| --- | --- | --- |
| CAL-Q1 | Should inspection booking show the inspector's free slots? | No in R1 (11.4). Needs an availability rule. |
| CAL-Q2 | One feed per user, or one per project? | One per user and tenant, spanning the user's projects (11.5). |
| CAL-Q3 | Is S0-only enough for a feed, or do users want attendees in the file? | S0 only. Attendees are visible in the app. |

## 12. Acceptance criteria for U-40, U-41 and U-44

The lines of `docs/product/gap-analysis-L041.md` §5.5 are adopted as numbered criteria. The three leak tests AL-1 to AL-5 (10.2) are unchanged and apply to every criterion. Tests are named so a reviewer can find them.

### 12.1 U-40, the package view of one subcontractor

**What "package" means.** The package is one record-only subcontractor's work: the records that name it (`subcontractor_org_id`), its trade and its location subtree. It is a filter of the main contractor's dashboard and adds no scope type: the filter only narrows what the policy service already allows the main contractor's user. It shows drawings and specifications (W27, W06), tasks (W01), progress (W03), deliveries and site stock (W46), the blockers that stop or involve the package (W35) and the meeting items about it (W22).

| ID | Criterion | Test |
| --- | --- | --- |
| AC-U40-1 | A main contractor user filtering by one subcontractor sees only that package's drawings, tasks, deliveries and blockers. | Seed two domestic subcontractors. Each filtered widget returns only the chosen one's rows. The other's sentinel counts never appear (AL-1, AL-2). |
| AC-U40-2 | A widget shows nothing the policy service denies. | Remove a permission or a grant: that widget is dropped from the layout, and a direct request for its data returns the same `404 NOT_FOUND` as an unknown id (AL-8). |
| AC-U40-3 | A widget with no R1 data shows an empty state, not an error. | A project with no deliveries, no blockers and no drawings for the trade renders each widget with its empty state, HTTP 200. |
| AC-U40-4 | The package view joins the five things in one place: drawings, tasks, progress, deliveries and blockers. | Playwright: a main contractor user picks a subcontractor and finds a widget for each, in the template order, with no blank area. |
| AC-U40-5 | Meeting notes show only the items about the chosen subcontractor. | W22 filtered to the subcontractor returns its actions and tagged minutes items. An item about another is absent, and so is its count (design 03 §2.7). |

### 12.2 U-41, the client remote-oversight dashboard

The page is the **oversight band**, the first section of the `developer` and `pmc` default templates (2.4), holding W36, W03, W41, W35, W37 and W33. It loads first and alone on a phone. The progress module's oversight read (`docs/design/live-progress-report.md` §7) feeds W03, W36 and W37.

| ID | Criterion | Test |
| --- | --- | --- |
| AC-U41-1 | A `developer` user sees progress, open blockers, days to handover and adherence on one page. | Sign in as `u-sami`. The oversight band shows certified progress against plan, the blocker count, the handover countdown and the adherence band, with no navigation needed. The seeded story holds: 54.5% against 60.9%, handover in 290 days. |
| AC-U41-2 | With a contractor rate present in the data, no rate or price is rendered on the page. | Seed a contractor rate and a subcontract amount. Scan the rendered page, every widget response, the PDF and the Excel export for the sentinel amounts: none appears (AL-10). |
| AC-U41-3 | The five answers are present: progress, open issues, time to handover, timeline adherence and delay alerts, with the top delays and their responsible party. | One test asserts the five blocks and the top delays list (including a subcontractor delay, L-039). |
| AC-U41-4 | The first load is light enough for a phone. | The oversight band makes at most nine widget requests, each response is at most 32 KB (2.6), and the section meets the LCP budget (10.3). |
| AC-U41-5 | One widget failing leaves the others visible. | Fail one provider in a test: that tile shows an error with a retry, and the other tiles render. |
| AC-U41-6 | The handover countdown with no date set says "date not set", never zero. | Clear the milestone date: W36 shows "date not set" (U-53 owns the rule, and this criterion checks the display). |

### 12.3 U-44, the combined calendar

| ID | Criterion | Test |
| --- | --- | --- |
| AC-U44-1 | A WIR slot and a meeting appear in the `mine` calendar of every person named on them and of every user the open step is assigned to (within their own organisation and scope), and of nobody else, and never an event the viewer fails `canView` for. | Create a WIR with a confirmed slot and a meeting. Every named person has both. The assignee of the open step has the WIR. **An uninvolved organisation's user who holds the same role (for example a client-side inspector) does not have it**, and does not see a requested or proposed slot, only the confirmed time in `visible`. A user who is neither named, nor an assignee, nor can read the record has neither (AL-11, oracle). |
| AC-U44-2 | Rescheduling updates the invite file and notifies the people named. | Move the meeting and re-confirm the slot. The `.ics` has the same `UID` and a higher `SEQUENCE`, the planner raised one notification per named person, and nobody else got one. |
| AC-U44-3 | The calendar shows meetings, WIRs, MIRs, authority inspections and tender deadlines in day, week and month views. | One test per kind and view. A window over the cap returns `422 CALENDAR_WINDOW_TOO_LARGE`. |
| AC-U44-4 | The filter is the policy service's, not the client's. | Call the API directly with every `kinds` and `include` combination as each viewer. The result never exceeds the oracle's set (AL-11). |
| AC-U44-5 | The client side sees the confirmed time of an inspection and not the booking detail. | As the developer, a `visible` calendar shows the confirmed slot and never a requested or proposed slot (design 04). |
| AC-U44-6 | The `.ics` feed is GET-only, its token is stored hashed, it is revocable, and it expires. | `POST` to the feed route is `405`. The database holds only the hash. After `DELETE /me/calendar-feed` the old URL returns `404`. After `expires_at` it returns `404`. Rotation kills the old token (AL-12). |
| AC-U44-7 | The feed leaks nothing beyond the user's current scope and nothing beyond S0, with generic titles by default. | Remove the user from a meeting and fetch: the event is gone. Scan the file for attendee names, minutes text, room details and record titles: none by default. With the opt-in, titles appear and nothing else is added. A deactivated user's token returns `404`. |
| AC-U44-8 | An unknown, malformed, expired and revoked token are indistinguishable. | The four cases return the same status, body and headers, and take the same number of queries (the constant-time check of 11.5). |

The two new leak tests join section 10.2:

- **AL-11 Calendar oracle.** For every viewer, every kind and each of `mine` and `visible`: the event set equals a brute-force oracle. For `mine` the oracle loads every source record and keeps those where **(the viewer is named, or the engine's current assignee set, resolved for the viewer's own organisation and scope, contains the viewer) AND the policy service's `canView` is true**; slots outside the viewer's involvement are reduced to the confirmed time. For `visible` it adds records for which the policy service's `canView` is true (and, for slots, booking detail is readable). It also asserts the metamorphic property of AL-2: changing a record outside the viewer's scope leaves the response byte-identical.
- **AL-12 Feed.** A revoked, expired, rotated, malformed and cross-tenant token all return the same `404`. A feed principal cannot call any other route. The raw token never appears in the database, an event, an audit entry or a log line, **including the request log, the 404 handler's log and the `securityEvent` line, which show the route template** (a test fetches with a canary token and greps every log sink). The default feed carries generic titles only, and a full-title feed carries titles only for a user who opted in. A bidder's feed holds only its own tender's deadlines and no bidder list. The per-IP limit for unknown tokens returns `429` without revealing existence. Mutation checks: store the raw token, drop the expiry check, allow POST, widen the feed to another user's scope, log the concrete path, emit full titles without the opt-in.

## Appendix A. Measurement queries

Environment: PostgreSQL 16.15 (Ubuntu 24.04 package), `shared_buffers=256MB`, `max_parallel_workers_per_gather=0`, `fsync=off`, local socket. Each query was run as a role without `BYPASSRLS`, after `set_config('app.tenant_id', '21', true)` in a transaction, with `EXPLAIN (ANALYZE, TIMING OFF, SUMMARY ON)`, seven runs, median reported. Viewer organisation 2105, project 2101, in a tenant of 1.5 million rows over 10 projects.

```sql
-- Q1 live and read model: status counts for a subcontractor-scoped viewer
select kind, status, count(*) from records
 where tenant_id = 21 and project_id = 2101 and (owner_org = 2105 or assigned_org = 2105) group by 1, 2;
select kind, status, sum(n) from records_rollup
 where tenant_id = 21 and project_id = 2101 and (owner_org = 2105 or assigned_org = 2105) group by 1, 2;

-- Q2 portfolio over 10 projects
select project_id, kind, status, count(*) from records
 where tenant_id = 21 and project_id between 2101 and 2110 group by 1, 2, 3;
select project_id, kind, status, sum(n) from records_rollup
 where tenant_id = 21 and project_id between 2101 and 2110 group by 1, 2, 3;

-- Q3 weekly trend
select date_trunc('week', created_at) w, count(*) from records
 where tenant_id = 21 and project_id = 2101 and kind = 1 group by 1 order by 1;
select date_trunc('week', d) w, sum(n) from kpi_daily
 where tenant_id = 21 and project_id = 2101 and kind = 1 group by 1 order by 1;

-- Q4 live only: organisation plus a location range (A4)
select count(*) from records
 where tenant_id = 21 and project_id = 2101 and status < 3 and assigned_org = 2105 and location_id between 100 and 140;
```

Data generator: `generate_series` with `random()` for status, organisation pair (12 per project), discipline, location (400) and creation date over 365 days. Rollup: `group by tenant_id, project_id, kind, status, owner_org, assigned_org`. Daily table: `group by tenant_id, project_id, kind, created_at::date`.

## Appendix B. Chart size measurement

`esbuild --bundle --minify --format=esm`, `react` and `react-dom` external, then `gzip -9`. Entry files imported only what R1 needs. Recharts 3.11.3: `LineChart, Line, AreaChart, Area, BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid` gave 485 995 bytes raw and 138 792 gzip. ECharts 6.1.0 with `LineChart, BarChart, GridComponent, TooltipComponent, AriaComponent, SVGRenderer` from `echarts/core` gave 548 668 raw and 188 734 gzip. d3-scale 4.0.3 (`scaleLinear, scaleTime, scaleBand`) with d3-shape 3.2.1 (`line, area, arc, pie`) gave 69 305 raw and 21 928 gzip.

## Appendix C. Sources

- npm registry, `npm view`, 2026-12-07: recharts 3.11.3 (MIT), echarts 6.1.0 (Apache-2.0), chart.js 4.6.3 (MIT), uplot 1.6.32 (MIT), d3-scale 4.0.3 (ISC), d3-shape 3.2.1 (ISC), @visx/shape 4.0.0 (MIT, not used).
- D3 documentation: <https://d3js.org/d3-shape/line> and <https://d3js.org/d3-scale/time>, read 2026-12-07.
- React `renderToStaticMarkup`: <https://react.dev/reference/react-dom/server/renderToStaticMarkup>, read 2026-12-07.
- W3C WAI, "Complex images" (short and long description, data table in `figcaption`): <https://www.w3.org/WAI/tutorials/images/complex/>, read 2026-12-07.
- ECharts option reference (`aria`): <https://echarts.apache.org/en/option.html>, fetched 2026-12-07. The page body is script-rendered and I did not verify its accessibility claims, which is one reason it was not chosen.
- Recharts: the `accessibilityLayer` option was found in the installed 3.11.3 source. The Recharts accessibility guide URL I tried returned 404, so its screen-reader behaviour is UNVERIFIED.
- Leader review of PR #76 (2026-12-07) and its rulings R1 to R8. PR #75 (live progress report design, sections 2.4, 3, 4), PR #79 (meetings and daily logs design, the `Blockers` port, section 2.9 and 9.3), PR #59 (ADR-0015: classes, registration, S0 email content, hostile fixture), PR #71 (API conventions: `row_version`, `STALE_VERSION`, `REFERENCE_INVALID`).
- Repository documents: spec 01 sections 3.3, 3.3.1, 3.4.1, 3.5, 8.8, 8.11 and 9 and its NFR table; spec 03 sections 5.4, 6 (R-14, R-15, R-21); PARTIES.md (PR #62); ADR-0004, ADR-0005 and Amendment 4 (PR #62); ADR-0013 D4, D6 and D12; ADR-0015 and ADR-0017 (open drafts); threat model T-02, T-16, T-17, T-18, T-30, T-41 and D-14.
- Not verified: the Node and Valkey client behaviour of single-flight locks (to be settled in S1), and the ISC, MIT and Apache licence terms are taken from the registry metadata, not from legal review.
