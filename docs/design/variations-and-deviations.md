# Design: variations, specification deviations, EOT records and owner approvals (R1)

- **Status:** Draft, written by a worker session for the leader (branch `claude/p4-design-variations`). Implementers follow it slice by slice (section 14).
- **Home:** spec 05 (`contracts` module) for variations and EOT claims, with the deviation register as a new record family that spec 05 owns because a deviation is the cause of a change record. Specs 02, 03 and 04 call it through ports (section 9.3).
- **Ledger:** L-050 (material samples, section 4.2a), L-045 (the owner's dashboard shows deviations from the specification and variations, and some items go to the owner to approve or reject), L-039 (commercial values follow the contract, site status follows the project), L-023 (approval loops between contractor, consultant and developer), L-041 (review chain, role dashboards), L-043 (the host is the consultant or the project owner), L-044 (parties and contract forms).
- **Research it builds on:** `docs/product/research/uae-owner-oversight-variations-delays.md` (on `main`): notice duties, delay causes, the Engineer's authority and the owner's approval, Articles 816, 828 and 829.
- **Decisions it builds on:** ADR-0005 and Amendments 2 and 4 (table classes, class `CON`, `contract_party`; PR #62), ADR-0006 (contract terms are data), ADR-0007 (attachments), ADR-0013 (outbox), ADR-0014 (approval engine, including D9 commercial facts and D10 conditional owner escalation; PR #43), ADR-0015 (notifications and My Work; PR #59), ADR-0017 (document jobs with `commercialScope`; PR #60).
- **Leader rulings applied (2026-12-07):** R1 camelCase JSON and snake_case columns. R2 `row_version`, `If-Match`, `rowVersion` and an ETag, no version in bodies. R3 409 only for `STALE_VERSION`, `STEP_NOT_OPEN` and `IDEMPOTENCY_IN_PROGRESS`, every other business rule is 422 with its own code. R4 a hidden or missing path id or scoping query id is 404 `NOT_FOUND`, a body id is 422 `REFERENCE_INVALID`, authorisation is 403 `FORBIDDEN`. R5 every project-owned route sits under `/v1/projects/{projectId}/`. R6 the platform idempotency store. R7 anything derived from a CON record is CON. R8 reuse the shared pieces. R9 one class per table, with a `security_invoker` `UNION ALL` view for readers that need two classes. The money rules of L-039 restated in section 1.3.
- **Not covered:** valuation of approved variations into payment certificates (R2, spec 05 section 6.1), prolongation cost formulas and the claim evidence pack (R2), the dispute matter (R4), the user interface layouts, and the dashboard widgets themselves (the dashboards design owns them, section 12 says what they read).

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this document has a subcontractor or supplier, or one of their roles or personas, sign in, act, read or be notified, the main contractor does it instead and names that organisation on the record. Nothing is sent to it. This paragraph prevails over the text below.

**No money in R1 (ledger L-062).** Prices in variations carry no money in R1, and the owner is asked about them when that work is planned. Build no price entry and no price display in R1. The amounts in this design arrive with that work.

## 1. Scope and deferrals

### 1.1 What the owner asked for (L-045)

The owner's and the developer's dashboard must show two things the project has to answer for: every **deviation from the specification** (anything that departs from the specifications, drawings and bills of quantities the owner paid for), and every **variation** (for example after heavy rain stopped work). Consultants and contractors raise variations for many reasons. The consultant normally signs. Some items, such as variations above the Engineer's authority, go to the owner to approve or reject.

The first plan put variations in R2, next to payment certificates. A variation record and its approval chain are an approval loop between contractor, consultant and developer (L-023), the loop R1 exists to serve. So the **register and the approval chain move to R1**. Valuation of an approved variation into a payment certificate stays R2, because the certificate itself is R2.

### 1.2 Scope by release

| Capability | Release | Notes |
| --- | --- | --- |
| Variation register on the main contract: contractor request, Engineer's instruction with the contractor's quotation, request for proposal, owner request, delay-driven change | **R1** | Sections 3 to 6. Replaces spec 05 `potential_variation`, `variation_instruction` and `variation_order` with one `variation` record (section 3.2) |
| Approval chain: contractor, then consultant, then the owner when the item is above the Engineer's authority or in an owner-reserved category | **R1** | ADR-0014 `when` and D10 re-planning. Threshold and categories are per contract (section 3.5) |
| Owner prior approval before the Engineer issues an instruction, where the contract requires it | **R1** | Separate template `05.variation_prior_approval` (section 5.2) |
| Subcontract variation register: subcontractor request, main contractor decision, all CON on the subcontract | **R1** | Section 3.4. Two-party chain, no consultant and no owner step |
| Specification-deviation register with the owner's approval where required | **R1** | Section 4 |
| EOT claim record, its link to delay events, the responsible party, determination of days and the owner's acceptance | **R1** | Section 6. See 1.4 for the line between R1 and R2 |
| "Waiting for the owner" queue across variations, deviations and EOT claims | **R1** | Section 7 |
| Variation valuation into an IPC, retention and VAT treatment | R2 | Spec 05 section 6.1 and R-6. A status `approved` is the only thing the IPC reads |
| Contract notice clocks and the non-blocking `notice_period_elapsed` indicator (section 1.4), claim bundle, prolongation formulas, concurrent-delay analysis, applying an approved EOT to the completion date and the baseline (E-45), bond and policy extension tasks | R2 | Need contract terms (E-41), the R2 schedule and the delay evidence chain (U-23) |
| Subcontract EOT claims and back-to-back passing of an EOT | R2 | The time effect of a subcontractor delay already reaches the consultant and the owner through the delay record (section 1.3) |
| Variations on consultancy, supply and manpower contracts | R2 | `variation.contract_kind` is limited to `main` in R1 (section 3.2) |
| Dispute handling of a rejected variation | R4 | A rejected record can be resubmitted or withdrawn. A link to a `dispute_matter` arrives with it |
| AI hints on deviations (compare a submittal with the baseline sheet) | later | Hook only, through the document-control hint port (ADR-0008 amendment) |

### 1.3 Money and time, per L-039

| Fact | Class | Who sees it |
| --- | --- | --- |
| Main-contract variation: title, cause, status, days claimed and assessed, location, whether it carries cost (`hasCost`) | WSH | Everyone on the project, under normal permissions |
| Main-contract variation amounts, quotation, assessment, reasons that discuss price | CON (main contract) | Participants on the `contract_party` list of the main contract: the contractor, the developer (employer), the PMC, the PQS, and the consultant **only if named `engineer`** on the contract |
| Subcontract variation: the whole record, including its existence, its title and its amounts | CON (the subcontract) | The subcontractor and the main contractor. The consultant, the PMC, the PQS and the owner are not on the subcontract and get 404 |
| The **time effect** of a subcontractor delay | WSH (`delay_event`, spec 03) | Reaches the consultants and the owner, with no amount (spec 01 R-66) |
| Deviation from the specification: what, where, which clause, severity, status, whether it carries cost | WSH | Everyone on the project |
| Deviation cost impact or saving | CON | Parties of the contract under which the contractor performs |
| EOT claim: delay events, days claimed and decided, responsible party, status | WSH | Everyone on the project |
| EOT cost claimed | CON (main contract) | As the main-contract variation amounts |

**R1 stores no variation money (L-062).** The CON rows above fix where an amount will live when R2 adds it. In R1 there is no amount, quotation value or cost figure in any variation, deviation or EOT record, only `hasCost`. Who may read amounts in R2 is a question for the owner when that work is planned.

Three consequences shape the design:

1. A subcontract variation has **no WSH row at all**. The existence of a priced subcontract change is itself commercial. What reaches the consultant and the owner is the delay (time only) and, if the main contractor chooses to pass the change up, a **new main-contract variation** that the main contractor raises on its own contract. The link runs from the subcontract side to the main side, never the other way (section 3.4).
2. A main-contract variation is **two rows in one transaction**: a WSH row with no amount and a CON row with the money (ADR-0005 Amendment 4b). The WSH row carries `hasCost` and nothing else about money. That WSH row is the money-free early-warning register of U-65 (section 3.2).
3. Nobody who is not on the contract learns a price from a title, a comment, an event, a notification, a count or a total. Section 10 lists the tests.

### 1.4 EOT: R1 record, R2 claim workflow

R1 builds the **record and the decision**, not the full claim workflow. The reason is dependency, not effort. An EOT claim in the full sense (spec 05 section 5.6) needs five things R1 does not have: contract notice clocks from the contract term register (R2, E-41), the `contract_notice` record created from a flagged letter (E-15, R2), the delay evidence chain with automatic linking (U-23, R2), the R2 schedule and fragnet analysis, and the revised baseline from an applied EOT (E-45, R2). Building a clock without its terms would mean hard-coding a period, which ADR-0006 forbids.

What R1 does build, because the owner needs it now and it depends only on R1 data:

- the claim as a record, with the delay events it relies on (R1 delay events from the progress design, PR #75, and hindrances from the daily-log design, PR #79), the responsible party, the days claimed, the date the notice was served (entered by hand, with the clause reference), and the contractor's claimed cost (CON);
- the consultant's determination of days and the owner's acceptance, in the same engine chain as variations;
- the owner's "waiting for me" entry and the dashboard rows.

R1 states plainly in the UI that **no notice period is being checked**, and the indicator below does not exist in R1. The **contract-date ledger entry** that records the revised completion date is R1 (section 6.3a). Applying the decision to the schedule (the baseline revision task) and extending bonds and policies is R2. Until then the progress module's R1 "revised baseline with a reason" path (PR #75, section 7) is the only way to move the baseline, and a person does it by hand.

**No time bar is ever decided by the system.** Research section 3.1 finds that whether a UAE court or tribunal enforces a notice time bar is not predictable (Articles 113(2), 221(1) and 106 of the Civil Transactions Law; practitioner reports of onshore courts declining to treat notice clauses as a bar, and a DIFC decision enforcing one). So the R2 design has **no `lapsed` state**. It has a **non-blocking, reversible indicator `notice_period_elapsed`** on the claim and the early warning:

- It is computed from **contract data**, the notice and detailed-claim periods in the contract-term register (E-41), for example 28 days for the notice and, under FIDIC 2017, 84 days for the fully detailed claim (1999: 42 days). The system never holds a period as a constant.
- It is shown as a fact with the dates ("notice period elapsed on ...") to every viewer who sees the claim. It **never stops** a claim from being submitted, assessed or decided, and no transition reads it.
- It is **reversible**: the Engineer may waive a late notice or a late detailed claim in extenuating circumstances under FIDIC 2017, and a recorded waiver (who, when and why, recorded as a WSH fact with no amount) clears the indicator. The 2017 period for a notice of dissatisfaction with a determination **cannot be waived**, so a waiver is refused for that period (`422 NOTICE_PERIOD_NOT_WAIVABLE`).
- Whether a notice period matters legally is a question for counsel and the tribunal, not for the product (VP-9).

## 2. UAE practice and sources

This section records what the design relies on and how sure it is. Nothing here is legal advice. A rule that matters becomes a contract term or a rule-pack value (ADR-0006), never code.

| ID | Statement | Source and status |
| --- | --- | --- |
| VP-1 | FIDIC 1999 (Red, Yellow, Silver Books) deals with variations in clause 13 (right to vary, value engineering, variation procedure, daywork) and with the contractor's time claim in sub-clause 8.4 and the claims procedure in sub-clause 20.1. FIDIC 2017 moves the extension of time to sub-clause 8.5 and merges the claims procedure into sub-clause 20.2 | Clause numbers from law-firm commentary, for example the CMS and Fenwick Elliott notes on the 2017 claims provisions ([CMS](https://cms.law/en/gbr/legal-updates/new-fidic-second-editions-revamped-claims-and-dispute-resolution-provisions), [Fenwick Elliott](https://www.fenwickelliott.com/knowledge-hub/international-quarterlies/issue-25/changes-to-the-claims-provisions-in-the-2017-fidic-red-book/)). **UNVERIFIED** against the FIDIC text, which is copyrighted and was not obtained. The product stores the clause reference the user types |
| VP-2 | FIDIC 2017 sub-clause 20.2: a notice of claim within 28 days of awareness, and a fully detailed claim within 84 days. FIDIC 1999 sub-clause 20.1: 28 days for the notice, and 42 days for the fully detailed claim | [Clyde and Co](https://www.clydeco.com/clyde/media/blogslibrary/brexit/Clyde__Co_-_FIDIC_Red_Book_2017_-_A_MENA_Perspective_FINAL.pdf) gives 84 days for 2017 (research section 3.1). The ICC guest note on the 2017 claims also gives 28 and 84. **UNVERIFIED** against the text. **Spec 05 section 5.6 and UAE-13 say "28-day notice with a 42-day detailed claim" for 2017, which this commentary contradicts. The 42-day figure belongs to the 1999 form.** No code changes, because the periods are contract terms, but the spec text needs correcting (section 13) |
| VP-3 | The Engineer instructs a variation (2017 sub-clause 13.3.1) or asks the contractor for a proposal first (13.3.2). Value engineering by the contractor is sub-clause 13.2. The 1999 and 2017 forms differ in detail | Same status as VP-1. The design supports both paths: origin `engineer_instruction` and origin `proposal_request` (section 3.2). Commentary describes the 1999 sub-clause 13.2 as value engineering and 13.3 as the procedure. **UNVERIFIED** |
| VP-4 | Adverse weather. An extension of time for "exceptionally adverse climatic conditions" is sub-clause 8.4(c) in 1999 and 8.5(c) in 2017, where it is tied to Unforeseeable conditions having regard to climatic data made available by the Employer or published for the Site's location. It gives time and, as usually drafted, no cost. **Ordinary heavy rain does not qualify by itself.** Many UAE contracts amend or delete the clause, so the contract wording decides. Private utilities and public authorities are a separate cause (2017 sub-clause 8.6, research section 3.2) | [CMS on adverse weather in the UAE](https://cms.law/en/are/legal-updates/adverse-weather-conditions-in-the-uae-what-can-be-claimed) and the research file. **UNVERIFIED** against the FIDIC text. The design therefore treats a weather stoppage as a **time-only delay** by default (`cause_party = neutral`, `neutral_cause = weather`, from PR #75). A cost claim on it is possible only because the contractor enters one, and the system never decides entitlement |
| VP-5 | UAE particular conditions often reserve some changes to the employer: the Engineer may not instruct above a stated value, or in stated categories (for example scope or specification changes), without the employer's prior approval | Practice knowledge from the lifecycle research (`docs/product/research/uae-project-lifecycle.md` section 2.4 says UAE projects amend FIDIC by particular conditions). **UNVERIFIED** as a general statement. This is why the threshold and categories are per contract (section 3.5) and why prior approval is a separate template |
| VP-6 | **Federal Decree-Law No. 25 of 2025 (Civil Transactions Law), in force 1 June 2026.** Article 829(1): where the contract for work is for a fixed (lump-sum) price on an agreed design, the contractor may not claim an increase even if material or labour prices rise. Article 829(2): where the design is changed or added to, the contractor may not claim any increase in the price unless the cause is the owner's fault, or the change was made with the owner's permission **and** the contractor agreed an increase with the owner. Article 829(3): if exceptional general circumstances that could not be foreseen destroy the contractual balance, the court may restore it, including by extending the time, increasing or reducing the price, or ending the contract. Article 828(1): in a contract on a unit-rate basis, if the agreed design needs a quantity beyond the estimate, the contractor must notify the owner and state the expected increase, or loses the right to recover the excess cost. Article 828(2): if the excess is onerous the owner may withdraw and stop the work, paying for the work done | Read on 2026-12-07 from the Arabic text of the official federal decree-law as published by Dubai Municipality (204 pages, pages 120 to 121 of the PDF; link in section 15). The translation is the author's own. The article numbers and the substance were read, **the full chapter was not**, and no transitional rule for contracts signed before 1 June 2026 was checked. The earlier regime (Federal Law No. 5 of 1985) was **not re-read**. Interpretation, not verified: an Engineer's instruction without the owner's agreement may not entitle the contractor to more money under the statute, which is a reason to record owner approval and agreement as evidence. **Counsel must confirm** |
| VP-7 | Under VP-6, a written record of the owner's permission and of the agreed increase is the evidence the statute names. The product therefore keeps the owner's approval as a **signed decision bound to the exact version and attachments** (U-14, signatures design PR #72) | Design consequence, not a legal conclusion |
| VP-9 | Time bars. Whether a UAE onshore court or tribunal enforces a notice time bar is not predictable. The contract is binding (Art. 113(2)), performance follows good faith (Art. 221(1)), abuse of rights is unlawful (Art. 106). Practitioners report onshore tribunals declining to treat notice clauses as a bar, while the DIFC Court of Appeal enforced one (Panther v Modern Executive Systems [2022] DIFC CA 016). The DIFC is a separate common-law jurisdiction | Research section 3.1, official text of the law for the articles, industry sources for the case reports. **Counsel to confirm.** Design consequence: record notices and dates as facts, never decide that a claim is barred (section 1.4) |
| VP-8 | Specification deviations and "approved as noted" are not statutory concepts. They are contract administration practice. The default review outcome set (A to D, spec 02 section 5.3) is a product convention | Practice knowledge. No external source |

**Contract form decides the Engineer.** ADR-0005 Amendment 4 gives the main contract a `contract_form` (`fidic_red`, `fidic_yellow`, `fidic_silver_epc`, `bespoke`) and a `contract_party` role `engineer`. This design uses only the role. In a Silver or EPC contract there may be no Engineer: the chain then has no consultant step and the owner or the PMC (role `pmc`) acts in its place (section 5.1, rule 4).

## 3. Data model

### 3.1 Conventions

- **Code layout.** A NestJS module `contracts` with sub-modules `variations`, `deviations` and `eot` in `apps/api/src/modules/contracts/` (spec 05 section 4.1). Each follows Standards section 2: transport, application, domain, infrastructure. Domain code is pure: state guards, the owner-approval rule, the cost-flag coherence check. Other modules reach it only through its ports and events.
- **Tables** are plural `snake_case` as in the existing code. Ids are `uuid`. Every table carries the common envelope (`tenant_id`, `project_id`, `created_at`, `created_by`, `updated_at`, `updated_by`, `row_version`) and `ENABLE` plus `FORCE ROW LEVEL SECURITY`, with the tenant predicate of the other designs. Foreign keys are composite and start with `tenant_id`. Enums are `text` with `CHECK`.
- **Money** is `<name>_minor bigint` plus `currency char(3)` (glossary C-33). Variation amounts are **signed**: a net omission is negative. Money columns exist **only** in tables of class CON.
- **No WSH table here has a `*_minor` or `currency` column.** The fitness test of Amendment 4 fails the build if one appears.
- **Free text** is one `body` plus `lang` (`en` or `ar`), or `title_en` and `title_ar` with at least one non-blank. Every free-text field on a WSH or GRT row calls the shared guard `containsMonetaryAmount(text)` and returns `422 MONEY_IN_TEXT` (the code and the function belong to the blocker design, PR #79 section 2.4). The guard is a guard rail. The structural rule (no money in the WSH row) is the control.
- **Numbers** come from `NumberingService.allocateNumber(tx, {recordType, projectId, context})` and are never written by this module (R8). Record types and patterns are registered at boot: `variation` as `VAR-{CTR}-{SEQ:3}`, `subcontract_variation` as `SVAR-{CTR}-{SEQ:3}`, `deviation` as `DEV-{PROJ}-{SEQ:4}`, `eot_claim` as `EOT-{CTR}-{SEQ:3}`. `{CTR}` is the reference of the contract the record belongs to (a contract header is WSH, so the reference is not secret). `variation`, `deviation` and `eot_claim` numbers are counted within the contract (`allocateContractNumber`), as `subcontract_variation` numbers are, so a gap tells no contractor about the records of another: a number is unique within its contract, and until the number pattern has a contract token the default printed is `{series}-{PROJ}-{SEQ:4}`. The number is allocated at **submission** (a deviation: when its assessment starts), not at creation, so a draft has `draft_ref` only (as in the document-control design). Numbers are never reused, a withdrawn record keeps its number.
- **CON writes.** A CON row is written only inside the transaction of an actor whose participant is party to the contract (the `WITH CHECK` of `contract_isolation` enforces it), or by a **registered job role** that has a fitness-registry entry and mutation tests. **This design registers no job role.** The engine hooks that write `approvedMinor`, `assessedMinor` and `decisiveMinor` run inside the deciding actor's own decision transaction, and the owner, the consultant and the contractor are parties. Timers, the planner, rollups, document jobs and the owner queue never write CON. A test attempts each CON write from a non-party session and from an unregistered role and expects failure (T-CON-W, section 10).
- **Concurrency.** Every update is `UPDATE ... SET row_version = row_version + 1 WHERE id = $1 AND row_version = $2`, and a zero-row result is `409 STALE_VERSION`. On the wire the client sends `If-Match` and reads `rowVersion` and the ETag.

### 3.2 The variation: one lifecycle, two rows

Spec 05 has three tables (`potential_variation`, `variation_instruction`, `variation_order`) for what is one record at three stages. They are replaced by **one** `variation` record so a variation has one number, one status and one history. The old stage names become statuses (section 5.1). Spec 05 section 4 and 5.5 change accordingly (section 13).

#### The register has no money (U-65)

The owner signed off the early-warning register as "a register of possible variations with cause, time and scope effect and status, without money. Money joins in R2" (`docs/product/r1-scope-signoff.md`, U-65). This design keeps that promise as follows.

| Part | What it is | Money | Who sees it |
| --- | --- | --- | --- |
| **The register** | The WSH table `variations`: title, cause, origin, status, time effect, location, `hasCost` | **None.** No `*_minor` or `currency` column, and no price in any text field (R7, `MONEY_IN_TEXT`) | Everyone on the project who holds `variation:view`. It is the same register for every party |
| **The commercial sibling** | The CON table `variation_commercial` and its ledger `variation_cost_entries`. A separate record, not a view of the register and not part of it | All amounts: estimate, quotation, assessment, approved value | Only the parties on the main contract (section 1.3). Everyone else gets `404` on it |

Three consequences:

1. **Nothing in the register changes when money is added.** A quotation is written to the sibling. The register row changes only by `hasCost` going to true (rule R-VAR-2). A reader who is not a contract party cannot tell the size of a change from the register, a count, an event or a notification.
2. **The sibling exists in R1 for a reason that is not the register.** The approval chain needs a price to decide whether the owner must approve (section 3.5), and the contractor, the consultant and the owner must record what they agreed (section 5.1). The sign-off's "Money joins in R2" is read as: money joins the *register and the dashboards' shared views* and the payment valuation in R2 (spec 05 section 6.1). In R1 a price lives only in the contract-scoped sibling.
3. **The conflict recorded in `docs/product/r1-coverage.md` is closed.** The earlier text of section 1.3 ("a main-contract variation is two rows in one transaction") and the sign-off agree once the register is read as the WSH row alone.

Rule **R-VAR-10 (the register reads only `variations`)**: every register read path reads the WSH table and no CON table. The paths are the list and detail routes, `GET P/variation-register`, the `variation-register` export (section 8.3), the W15a widget and its rollup, the `variation.*` events, the notification type `05.variation.status_public`, the search index and the owner's brief (U-70). Section 10.1 test T-ISO-12 proves it. A change that adds a join from one of them to a CON table fails the build.

**`variations`** (class WSH). One row per main-contract change.

| Column | Type | Notes |
| --- | --- | --- |
| `contract_id` | uuid NOT NULL | The main contract. `contract_kind text NOT NULL DEFAULT 'main' CHECK (contract_kind = 'main')` and a composite foreign key `(tenant_id, contract_id, contract_kind)` to `contracts (tenant_id, id, kind)` (which needs `UNIQUE (tenant_id, id, kind)`) make it impossible to create a WSH row for a subcontract. This is how R9 is met: the WSH table is for one kind of contract and has no conditional policy |
| `ref` | text NULL | `VAR-...`. Allocated at submission |
| `title_en`, `title_ar` | text | At least one non-blank. Scope title only. Guard `MONEY_IN_TEXT` |
| `origin` | text | `contractor_request`, `engineer_instruction`, `proposal_request`, `owner_request` |
| `cause` | text | `scope_change`, `design_change`, `site_condition`, `change_after_weather_delay`, `change_after_authority_delay`, `change_after_employer_delay`, `statutory_change`, `deviation_ratified`, `other`. A short code in `factsPublic` for the engine and for the owner-reserved rule. **The three `change_after_*` causes name a change that follows a delay** (protective works, re-sequencing, acceleration, a new access route). They are not the delay itself, which is a time-only `delay_event` and, if time is claimed, an EOT claim (section 6). A "delay-driven" variation therefore always has a delay link |
| `status` | text | Section 5.1 |
| `has_cost` | boolean NOT NULL DEFAULT false | True when a `variation_commercial` row exists. A bare flag, never an amount or an id. Written in the one transaction that writes the CON row, and a test proves they cannot drift (rule R-VAR-3) |
| `time_effect_days_claimed`, `time_effect_days_assessed` | integer NULL | Days of effect on the completion date, **informational**. Time is S0 (spec 05 section 3.3). **The EOT claim is the record of entitlement.** Dashboards count days from `eot_claims.days_accepted` only and never add variation days to them, so the same days are not counted twice (rule R-VAR-9) |
| `affects_completion` | boolean NOT NULL DEFAULT false | The contractor states whether the change affects the completion date. It prompts an EOT claim (section 6.4) |
| `awareness_date`, `early_warning_served_on` | date NULL | When the contractor became aware, and when it served the early warning. Entered by the user, never checked against a period in R1 |
| `early_warning_served_to` | text NULL | `employer`, `engineer` or `both`. **Notices go to the employer as well as the Engineer** (research section 3.1: Articles 816(3) and 828(1) of the Civil Transactions Law name the employer, and the FIDIC forms name the Engineer). The UI defaults to `both`. CHECK: not null when `early_warning_served_on` is set |
| `contract_notice_id` | uuid NULL | Reserved. In R2 the `contract_notice` record (spec 05, E-15, created from a letter flagged as a notice) is the proof that a notice was served, and this column points to it. No FK |
| `emergency` | boolean NOT NULL DEFAULT false | An instruction given to protect people or the works before prior approval could be obtained. Requires `emergency_reason` and creates an owner ratification step (section 5.2) |
| `emergency_reason` | text NULL | Guard `MONEY_IN_TEXT`. CHECK: not null when `emergency` |
| `prior_approval_status` | text NOT NULL DEFAULT 'not_required' | `not_required`, `pending`, `approved`, `rejected`. Written by the prior-approval template hook (section 5.2). The `issue instruction` guard reads it |
| `owner_approval_required` | boolean NOT NULL DEFAULT true | **Public result** of the owner-approval rule (section 3.5), computed at start and recomputed on re-plan. It says that an owner step is planned. It never says why in money terms |
| `instruction_id` | uuid NULL | The spec 02 `correspondence` row of kind `instruction_ei`, when the Engineer issued one. No FK (cross-module, validated through the document-control port). CHECK: required for origin `engineer_instruction` once status is `instructed` or later |
| `wbs_node_id`, `location_node_id`, `discipline_id` | uuid NULL | Where and which trade. Used by A3 (discipline) and the dashboards |
| `spec_section_ref` | text NULL | The clause or section the change concerns |
| `raised_by_participant_id`, `raised_by_org_id` | uuid | Who raised it. `owner_org_id = raised_by_org_id` |
| `workflow_instance_id`, `workflow_cycle` | uuid NULL, integer NULL | The current approval instance and cycle. No FK (ADR-0014 D1) |
| `decided_at` | timestamptz NULL | Set when the instance closes `approved` or `rejected` |

Constraints: `UNIQUE (tenant_id, project_id, ref) WHERE ref IS NOT NULL`, `UNIQUE (tenant_id, id)`, `UNIQUE (tenant_id, contract_id, id)`. Indexes `(tenant_id, project_id, status)`, `(tenant_id, contract_id, status)`, `(tenant_id, project_id, owner_approval_required) WHERE status = 'awaiting_owner'`.

**`variation_commercial`** (class **CON**). The money half. One row per variation that has cost, written in the same transaction as the WSH row.

| Column | Type | Notes |
| --- | --- | --- |
| `variation_id` | uuid PK | Composite FK `(tenant_id, contract_id, variation_id)` to `variations (tenant_id, contract_id, id)`, so the two halves cannot name different contracts |
| `contract_id` | uuid NOT NULL | The `contract_isolation` policy tests it (below) |
| `currency` | char(3) | |
| `estimated_minor` | bigint NULL | The contractor's early estimate at notification |
| `quoted_minor` | bigint NULL | The contractor's quotation (proposal) |
| `assessed_minor` | bigint NULL | The consultant's assessed value |
| `approved_minor` | bigint NULL | The value approved. Set by the engine hook at close, never by a client |
| `decisive_minor` | bigint NULL | `max(quoted, assessed)` in absolute value, the amount the owner-approval rule reads (section 3.5). Computed by the module, stored for evidence |
| `valuation_basis` | text NULL | `lump_sum`, `measured_rates`, `daywork`, `provisional_sum`, `omission` |
| `justification` | text, `lang` | Price-bearing text. CON because it may discuss price |
| `assessment_notes` | text, `lang` | The consultant's reasons. CON for the same reason |

`CREATE POLICY contract_isolation ON variation_commercial AS RESTRICTIVE FOR ALL USING (...) WITH CHECK (...)` is the policy of ADR-0005 Amendment 4, with `USING` and `WITH CHECK` both testing the tenant, the project and membership in `contract_party` for `app.participant_id`. No `OR`. The registry records the class `CON`, and the table has `contract_id NOT NULL` (the fitness test of Amendment 4 checks all of this).

**`variation_cost_entries`** (class **CON**). An insert-only ledger of what was proposed and decided in each cycle, so a dispute can show the history: `contract_id`, `subject_kind` (`variation` or `subcontract_variation`), `subject_id`, `cycle_no`, `kind` (`estimate`, `quotation`, `assessment`, `decision`, `revised_quotation`), `amount_minor`, `currency`, `entered_by_participant_id`, `entered_at`, `note`, `document_version_id` NULL (a priced quotation file, which is a price-bearing attachment, section 8). A trigger refuses `UPDATE` and `DELETE`. `variation_commercial` holds the current values and is rebuilt from the ledger in a test.

**`variation_delay_links`** (class WSH): `variation_id`, `delay_event_id`, `relation` (`caused_by`, `mitigates`), `linked_by`, `linked_at`. A delay event is WSH, so the link is WSH. **`variation_deviation_links`** (class WSH): `variation_id`, `deviation_id`, `relation` (`resolves`, `arises_from`). **`variation_baseline_links`** (class WSH): `variation_id`, `baseline_set_item_id`, `relation` (`changes`, `references`), so a variation says which approved drawing, specification or BOQ sheet it changes (document-control design section 2.13.1). A link to a quantities-only BOQ item is allowed. A link to a priced baseline file is refused with `422 REFERENCE_INVALID` unless the caller may read it.

### 3.3 Why two rows and not one CON row

The simplest design is one CON table with everything. It fails two of the owner's needs. The site team, the subcontractors whose scope the change touches, the design sub-consultants, the quality and planning teams and a consultant who is not named `engineer` must all see that a scope change exists, what it is, where it is, its status and its time effect, **without** the price (L-039, "site status follows the project"). The dashboards design and the progress design read time and status across the project. A WSH row with `hasCost` gives them that. The cost of the split is two inserts in one transaction and one invariant to test.

### 3.4 The subcontract variation: one CON row

**`subcontract_variations`** (class **CON**). Everything in one row, because everything is commercial.

| Column | Type | Notes |
| --- | --- | --- |
| `contract_id` | uuid NOT NULL | The subcontract. Composite FK to `contracts` with `contract_kind` in (`subcontract`), the same technique as `variations` |
| `ref` | text | `SVAR-{CTR}-{SEQ:3}`, `CTR` the subcontract reference |
| `title_en`, `title_ar`, `cause`, `status`, `origin` | as above | `origin`: `subcontractor_request`, `contractor_instruction`. Statuses: section 5.3 |
| `time_effect_days_claimed`, `time_effect_days_assessed` | integer NULL | A **subcontract** time effect, visible only to the subcontract's parties. It is not the main contract's EOT. **Whenever either value is greater than 0, a WSH `delay_event` (time only) must be linked or created before submit and before approval** (rule R-SUBVAR-2), so the time reaches the consultant and the owner (L-039) |
| `currency`, `estimated_minor`, `quoted_minor`, `assessed_minor`, `approved_minor` | | Money |
| `justification`, `assessment_notes` | text | |
| `passed_up_variation_id` | uuid NULL | The main-contract `variations.id` the main contractor raised to pass the change up. The WSH id of a main-contract row is not secret. **The reverse link is never stored**, so the consultant reading the main-contract variation cannot learn that a subcontract change exists behind it |
| `workflow_instance_id`, `workflow_cycle` | | |

The policy is the CON `contract_isolation` policy. **`subcontract_variation_delay_links`** (CON): `subcontract_variation_id`, `delay_event_id`, with `contract_id NOT NULL`. A subcontract variation can name the delay event that caused it. The delay event itself is WSH and reaches everyone. The **link** is CON, so nobody outside the subcontract learns which delay produced a priced subcontract change.

**Passing up.** The main contractor, holding `variation:create` on the main contract and `variation:view` on the subcontract (it is party to both), can raise a main-contract variation from a subcontract variation (`POST .../subcontract-variations/{id}/pass-up`). The command writes a **new** `variations` row and `variation_commercial` row with the main contractor's own figures (its price to the owner, which includes its margin, so the owner never sees the subcontract price) and stores `passed_up_variation_id` on the subcontract row. It copies the title only if the caller confirms the title carries no subcontract detail. A test proves that nothing of the subcontract row is copied except the title and the cause (section 10).

### 3.5 The owner-approval policy, per contract

UAE particular conditions often require the employer's approval above a value or for stated kinds of change (VP-5). The Engineer's authority is therefore **data per contract**.

**`contract_approval_policies`** (class **CON**, one row per contract): `contract_id`, `currency`, `engineer_authority_minor bigint NULL`, `owner_reserved_causes text[]` (a subset of the `cause` codes), `owner_reserved_deviation_severities text[]` (a subset of `minor`, `major`, `critical`), `owner_approval_always boolean NOT NULL DEFAULT true`, `owner_prior_approval_causes text[]` (causes that need the owner's **prior** approval before an instruction), `eot_owner_acceptance_required boolean NOT NULL DEFAULT true`, `eot_weather_ground_enabled boolean NOT NULL DEFAULT false`, `adverse_weather_clause_ref text NULL`, `emergency_ratification_days integer NOT NULL DEFAULT 3`. Written only by the employer side: a participant holding `employer`, `pmc` or `administrator` on the contract and the permission `contract:edit`. It is CON because it holds an amount (the authority). It is read by the module in the **submitter's** session at start and resubmit, as ADR-0014 D9 describes, and handed to the engine as `threshold.*`.

**Fail closed.** A contract with no policy row, or with `owner_approval_always = true`, sends **every** variation, deviation and EOT claim to the owner. A new project therefore needs no configuration to be safe, and the owner relaxes it deliberately. The default is a product default, not a legal rule.

**The rule** (a pure function, the same for the plan at start and the re-plan after assessment):

```text
ownerRequired(variation) =
     policy.owner_approval_always
  OR variation.cause IN policy.owner_reserved_causes
  OR variation.emergency
  OR (contract.pricing_basis = 'lump_sum'
        AND variation.cause IN ('design_change', 'scope_change', 'deviation_ratified'))
  OR decisiveAmount(variation) > policy.engineer_authority_minor
  OR policy.engineer_authority_minor IS NULL AND variation.has_cost

decisiveAmount = max(|quoted|, |assessed|)   -- a net omission above the limit also goes up
```

**Lump-sum contracts (Article 829(2), VP-6).** The main contract carries `pricing_basis` (`lump_sum` or `measured`), a WSH attribute of the contract header that spec 05 owns beside `contract_form` (section 13). For a `lump_sum` contract and a cause of `design_change`, `scope_change` or `deviation_ratified`, **no policy setting can remove the owner step**: the line above is outside `owner_approval_always` and the authority amount, and a policy write that tries to exclude those causes is refused (`422 POLICY_CANNOT_REMOVE_OWNER_STEP`). The statute is read to need the owner's permission and an agreed increase (VP-6), so both are recorded as evidence: the owner's signature binds the snapshot that includes **the contractor's quotation entry** (its agreed increase, section 8.2). Counsel to confirm.

`ownerRequired` is computed in the contractor's session at **start**, from the contractor's quotation, so the owner sees the upcoming item in the plan. It is **recomputed after the consultant's assessment** through the ADR-0014 D10 `onStepDecided` hook, in the consultant's session (the consultant is a party to the contract, so the CON `WITH CHECK` passes). The rule uses `max(quoted, assessed)`, so a lower assessment can never remove an owner step that the contractor's own figure triggered (open question OQ-3). The engine stores only the resulting plan as public data.

## 4. The specification-deviation register

### 4.1 What counts as a deviation

A deviation is a departure from what the owner paid for: the approved specification, the issued-for-construction drawings, the bills of quantities or the approved method. Six sources feed one register. They differ in who finds the deviation and in how it must end, so the record carries the source and the register does not merge them into one process.

| `source_kind` | Who finds it | Raised by | Typical outcome |
| --- | --- | --- | --- |
| `submittal_review` | A consultant reviewer flags a comment as a deviation, or approves a submittal "with comments" that departs from the specification (document-control design 2.13.2, `review_comments.is_deviation`) | The `DeviationRegister.raise` port, called when the review step is sealed | Accepted with conditions, or the submittal is resubmitted compliant |
| `substitution_request` | The contractor proposes an equal or alternative product or method. A material submittal (MAS) of kind "alternative" | The contractor, through the register or from a submittal | Accepted (often with a credit) or rejected |
| `value_engineering` | The contractor proposes a cheaper or faster alternative with a sharing of the saving (2017 sub-clause 13.2, VP-3) | The contractor | Accepted, which becomes a variation (omission or net change) |
| `technical_query` | An answered RFI or site instruction whose answer changes the specification (E-12 flags, document-control design 2.6) | The consultant or the contractor, from the RFI | The answer is ratified as a change, usually a variation |
| `sample_mismatch` | Material installed or found on site differs from the **approved sample** (L-050). Anyone checking the site can find it, **including the client side** (owner, PMC, PQS) | The finder, through the register or the material-samples screen. `sourceRecordId` is the approved sample submittal (kind `material_sample`, document-control design PR #69) and `sourceRevisionNo` its approved revision | Ends in **either a linked NCR or an `accepted_with_conditions` decision** (rule R-DEV-5). Rework follows the NCR |
| `unapproved_site` | An inspector or the consultant finds work that departs from the approved design or method and nobody approved it. It is an NCR with `is_unapproved_deviation` (quality design section 3.6) | The `DeviationRegister.raise` port, called inside the NCR's transaction | Rework required (the usual case) or retrospective acceptance |

### 4.2 Tables

**`deviations`** (class WSH).

| Column | Type | Notes |
| --- | --- | --- |
| `ref` | text NULL | `DEV-...`, allocated when the record leaves `raised` |
| `source_kind` | text | The six values above |
| `source_record_id` | uuid NULL | The submittal, RFI, instruction or NCR the deviation came from. No FK (cross-module). Validated through the owning module's port when entered by a person. Unique with the next two columns, so a port call is **idempotent** |
| `source_revision_no`, `spec_section_ref` | integer NULL, text | The revision (for a submittal) and the clause. Two unique indexes (nulls treated as equal, `NULLS NOT DISTINCT`, PostgreSQL 15 and later, and the project pins 18): (1) for every kind **except** `sample_mismatch`, `UNIQUE (tenant_id, project_id, source_kind, source_record_id, source_revision_no, spec_section_ref) WHERE source_kind <> 'sample_mismatch'`; (2) for `sample_mismatch`, `UNIQUE (tenant_id, project_id, source_record_id, source_revision_no, location_node_id) WHERE source_kind = 'sample_mismatch' AND status NOT IN ('closed', 'withdrawn', 'superseded')`. The second key **includes the location**, because the same approved sample found wrong in flat 101 and in flat 202 is two findings, and a repeat of the same finding **after it is closed opens a new deviation**. A `sample_mismatch` row requires `location_node_id` (`CHECK (source_kind <> 'sample_mismatch' OR location_node_id IS NOT NULL)`; the port returns `422 DEVIATION_LOCATION_REQUIRED`) |
| `title_en`, `title_ar`, `description`, `lang` | text | Guard `MONEY_IN_TEXT` on all |
| `category` | text | `material_substitution`, `dimension_or_tolerance`, `method`, `performance`, `finish_or_appearance`, `quality_grade`, `other` |
| `severity` | text | `minor`, `major`, `critical`. Set by the reviewer. `critical` affects structural, fire or life safety or an authority approval |
| `affects_authority_approval` | boolean | The deviation departs from a drawing or document an authority approved. It then needs the authority document process (spec 02 section 2.13.4) and the owner |
| `status` | text | Section 5.4 |
| `has_cost` | boolean | A CON row exists |
| `owner_approval_required` | boolean | Public result of the owner rule, as for variations |
| `decision` | text NULL | `accepted`, `accepted_with_conditions`, `rejected_rework`, `ratified_as_variation` |
| `conditions` | text NULL | The conditions of an acceptance. Guard `MONEY_IN_TEXT` |
| `resulting_variation_id` | uuid NULL | The main-contract `variations.id` when the deviation became a change |
| `ncr_id` | uuid NULL | Set for `unapproved_site`. The NCR keeps the reverse link `ncr_deviation_links` in the quality module |
| `wbs_node_id`, `location_node_id`, `discipline_id` | uuid NULL | |
| `raised_by_participant_id`, `raised_by_org_id` | uuid | |
| `workflow_instance_id`, `workflow_cycle` | | |
| `decided_at`, `decided_by` | | |

**`deviation_baseline_links`** (class WSH): `deviation_id`, `baseline_set_item_id` NULL, `approved_sample_revision_id` NULL (exactly one is set, CHECK; the sample revision is a document-control id validated through its port, no FK), `relation` (`departs_from`, `proposed_replacement`). This is the link to the **baseline document and the specification clause**. `baseline_set_items` carry `sheet_ref`, which is the sheet number or the specification clause, and a frozen `file_sha256` (document-control design 2.13.1), so a deviation shows the exact approved sheet it departs from, and the sheet cannot change under it. At least one `departs_from` link is required before the record leaves `raised` unless the baseline set has no item for the clause, in which case the reviewer states `spec_section_ref` and the system records that no baseline item exists.

**`deviation_commercial`** (class **CON**): `deviation_id` (PK, composite FK), `contract_id NOT NULL`, `currency`, `cost_impact_minor` (signed: a saving is negative), `contractor_share_minor` NULL (value-engineering share), `notes`. `contract_id` is the contract under which the contractor performs, resolved through the spec 05 contract read port (`Contracts.forParticipant`) in the same way as the NCR cost row (quality design 2.2). **Which policy applies.** The owner rule (section 4.3) always reads the **main** contract's `contract_approval_policies`, because the owner step sits on the main contract. When the cost effect falls **only under a subcontract**, the commercial row is on the subcontract and the WSH `has_cost` stays **false**, so the consultant and the owner learn nothing about a subcontract price; the owner rule then ignores cost for that deviation and uses severity, category and authority effect only. A deviation by a subcontractor's supplier has its commercial row on the **subcontract** if the cost effect is a subcontract matter, so the consultant never sees it (the visibility is by contract, not by deviation).

### 4.2a Mismatch with an approved sample (L-050)

Every material sample on site is a submittal (kind `material_sample`, with photo roles `as_submitted` and `as_approved`, added by the document-control design). An approved sample and its photos show on the client's side. When the client or anyone else finds a different material fixed on site, the mismatch must become a recorded issue and not be lost.

- **Who may raise it.** Any participant who can see the approved sample, **the client side included**. The owner side (developer, PMC, PQS) **and the subcontractor class** (domestic and nominated subcontractors, so a subcontractor's foreman who finds the wrong tile can raise it) get `deviation:create` limited to `source_kind = sample_mismatch` (section 13). A caller can raise it only for a sample revision it can see under its own grant. The register enforces the limit **in one place for all three**: another source kind from an owner-side or subcontractor-class caller is `403 FORBIDDEN`, while a sample id in the request body that the caller cannot see, or that does not exist, is `422 REFERENCE_INVALID`, never `403`.
- **What it links.** A `departs_from` link to the **approved sample revision** (`approved_sample_revision_id`), so the screen shows the as-submitted and as-approved photos next to the as-found ones. The sample's own photos are read through the document-control port under the viewer's grant. They are not copied.
- **Evidence.** The as-found photos attach to the **WSH** deviation row as normal attachments (role `as_found`, with the photo evidence metadata of U-18: geotag and capture time). A priced file is never needed.
- **Assessment.** The raiser's own organisation does not assess its own item (the engine's segregation rule). The consultant assesses and chooses: the installed material matches in substance (`accepted_with_conditions`, with a reason and any condition) or does not (a **linked NCR**, raised through the quality module, which then drives rework).
- **Rule R-DEV-5.** A `sample_mismatch` deviation cannot be `closed` until it has either a linked NCR (`ncr_id`, section 4.2) or the decision `accepted_with_conditions` with its conditions action closed, else `422 DEVIATION_SAMPLE_MISMATCH_UNRESOLVED`. A mismatch is never closed by "no action".
- The material-samples design builds the sample register on top of this record. This design only supplies the source kind and the link.

### 4.3 Which deviations need the owner

The same rule shape as variations (section 3.5), plus two deviation-specific triggers:

```text
ownerRequired(deviation) =
     policy.owner_approval_always
  OR deviation.severity IN policy.owner_reserved_deviation_severities
  OR deviation.severity = 'critical'
  OR deviation.affects_authority_approval
  OR deviation.source_kind = 'value_engineering'      -- the owner shares in the saving
  OR deviation.has_cost AND decisiveAmount > policy.engineer_authority_minor
```

A `minor` deviation with no cost and no authority effect is decided by the consultant alone (outcome `accepted` or `rejected_rework`). The consultant's own authority is a permission (`deviation:approve`), not a threshold, so a consultant without it can only recommend. The owner step, when planned, always follows the consultant's assessment in the serial chain.

### 4.4 Ending a deviation

- `accepted` and `accepted_with_conditions`: the record closes. The conditions become an action on the submitting organisation, tracked in My Work (the same engine "approved with comments" mechanism as submittals). An accepted deviation that changes price or time **must** also lead to a variation. The command `convert-to-variation` creates the main-contract variation with `cause = 'deviation_ratified'`, a `variation_deviation_links` row and `resulting_variation_id`. A deviation with `has_cost` cannot be closed `accepted` without either a linked variation or a recorded "no contract adjustment" reason, `422 DEVIATION_COST_UNRESOLVED`.
- `rejected_rework`: the contractor must comply. For `unapproved_site` the NCR remains the instrument for rework. The deviation stays open until the NCR is closed, and closing the NCR raises `ncr.closed.v1`, which the deviation consumer reads (section 9.2). For `submittal_review` the submittal's own resubmission gate applies.
- A deviation is never deleted. A mistaken one is `withdrawn` by its raiser before assessment, or `superseded` by the consultant (a duplicate), with a reason.

### 4.5 What the owner's dashboard reads

The dashboards design (PR #76) lists W15 "Variations" as R2 and CON, and has no deviation widget. This design asks for three changes (section 13): W15 becomes R1 and **splits** into W15a (WSH: counts, status, time effect, `hasCost`, by cause and by responsible party, read by everyone with `variation:view`) and W15b (CON: amounts, per contract the viewer is party to); a new **W40 Specification deviations** (WSH, with the severity, the source, the clause and the owner's decision; `deviation:view`); and a new **W41 Waiting for the owner** (section 7). The owner dashboard shows the number open, the number waiting for the owner, the oldest age, and the list, each row linking to the record.

## 5. State machines and the approval chain

All approvals run on the ADR-0014 engine. This module owns the **domain commands** the templates call and the **record state handler** that maps engine state to the record's `status`. It writes no engine table and builds no approval logic of its own (R8). Every transition writes the audit event and the outbox event in the same transaction (section 9).

### 5.1 Variation (main contract)

```mermaid
stateDiagram-v2
    [*] --> draft: create
    draft --> notified: serve early warning (optional)
    notified --> draft: continue editing
    draft --> prior_approval: engineer starts instruction, owner prior approval required
    prior_approval --> instructed: owner approves
    prior_approval --> withdrawn: owner rejects, engineer withdraws
    draft --> instructed: engineer issues instruction, no prior approval needed or emergency
    draft --> proposal_requested: engineer asks for a proposal
    proposal_requested --> proposal_submitted: contractor submits proposal
    instructed --> proposal_submitted: contractor submits quotation
    draft --> proposal_submitted: contractor submits (contractor request)
    notified --> proposal_submitted: contractor submits
    proposal_submitted --> under_assessment: engine opens consultant step
    under_assessment --> awaiting_owner: consultant assesses, owner step planned
    under_assessment --> approved: consultant approves, no owner step
    awaiting_owner --> approved: owner approves
    awaiting_owner --> rejected: owner rejects
    under_assessment --> returned: revise and resubmit
    awaiting_owner --> returned: owner returns
    under_assessment --> rejected: consultant rejects
    returned --> proposal_submitted: contractor resubmits (cycle n+1)
    rejected --> proposal_submitted: contractor resubmits (cycle n+1)
    returned --> withdrawn: withdraw
    rejected --> withdrawn: withdraw
    draft --> withdrawn: withdraw
    approved --> [*]
    withdrawn --> [*]
```

`returned` and `rejected` are the engine's `awaiting_resubmission` (ADR-0014 D3): a rejection is not terminal, because the contractor may resubmit a revised quotation or withdraw. `approved` is terminal. A change after approval is a **new variation**. (A dispute over a rejection is R4.)

| Transition | Who and permission | Guards (422 code unless stated) | Effects |
| --- | --- | --- | --- |
| create | Contractor or consultant: `variation:create`. Owner side: `variation:instruct` | The contract is the main contract (`VARIATION_CONTRACT_KIND_NOT_SUPPORTED`). The caller's participant is on the contract. A body id that is hidden is `REFERENCE_INVALID` | Draft with `draft_ref`. No number. No CON row yet |
| serve early warning | Contractor: `variation:edit` | Needs a description, a cause, an optional estimate. The estimate is **not** a field of the request to the register: it goes to the commercial sibling through `POST C/variations/{variationId}/commercial` (section 11.1) | `notified`. Records the awareness date, the date served and **who it was served on** (`employer`, `engineer` or `both`, `early_warning_served_to`). R1 checks **no notice period** (section 1.4). An estimate, if given, writes `variation_commercial.estimated_minor` and one `estimate` ledger entry in the same transaction and sets `has_cost`. The register row shows only `hasCost` |
| start instruction | Consultant (role `engineer`) or owner side: `variation:instruct` | `ENGINEER_NOT_NAMED` if the consultant is not `engineer` or `pmc` on the contract. If the cause is in `owner_prior_approval_causes` and not `emergency`, the engine template `05.variation_prior_approval` starts and the status is `prior_approval` | See section 5.2 |
| issue instruction | Same | `OWNER_PRIOR_APPROVAL_REQUIRED` unless `prior_approval_status = approved`, `not_required` or `emergency`. A spec 02 `instruction_ei` with a cost or time effect flag must exist (`VARIATION_INSTRUCTION_REQUIRED`) | `instructed`. Publishes the prompt to the contractor. The instruction document itself is the document-control module's |
| request a proposal | Consultant: `variation:instruct` | As above | `proposal_requested`. No instruction is issued yet |
| **submit proposal or quotation** | Contractor commercial manager: `variation:submit` | `PROPOSAL_INCOMPLETE` (cost: needs `quotedMinor`, `currency`, `valuationBasis`; time: `timeEffectDaysClaimed` is set or `affectsCompletion` is false). `COST_FLAG_MISMATCH` if `hasCost` and the CON row disagree. `DELAY_LINK_REQUIRED` when the cause is one of the three `change_after_*` causes and no delay event is linked. Every attachment `ready` and classified. A guard on `MONEY_IN_TEXT` for the public fields | Allocates `ref`. Writes `variation_cost_entries` (kind `quotation`). Computes `ownerRequired` and `decisiveMinor`. **Starts** (or resubmits) the engine instance `05.variation` with `factsPublic`, the `commercial` block and `threshold.*`. Status `proposal_submitted`, then `under_assessment` when the engine opens the first step |
| assess | Consultant QS: `variation:review` (outcomes `approved` and `rejected` need `variation:approve` and `variation:reject`, outcome-scoped per ADR-0014 ER-4) | The consultant is on the contract as `engineer`. SoD: the assessor is not the submitter (engine constraint) | Engine decision. A `onStepDecided` hook writes `assessedMinor`, recomputes `decisiveMinor` and returns the updated commercial block, so the engine re-plans the owner step (ADR-0014 D10, `workflow.replanned`) |
| owner decision | Owner representative (or the PMC within a delegated limit): `variation:approve` or `variation:reject` | Signature required, with MFA (signatures design 2.3, row 05). `SIGNATURE_REQUIRED`, `STEP_UP_REQUIRED` (401). A reason is required for reject and return (`COMMENT_REQUIRED`, requested of ADR-0014 in section 13) | Engine decision. On close: `approvedMinor` is written by the hook, `status` is set, `decided_at` stamped, `variation.approved` or `variation.rejected` published |
| resubmit | Contractor: `variation:submit` | `VARIATION_NOT_RETURNED` if the status is not `returned` or `rejected` | Engine `resubmit`, cycle n+1. A new ledger entry (`revised_quotation`). Earlier cycles are never edited |
| withdraw | Raiser: `variation:edit` | `VARIATION_ALREADY_DECIDED` after `approved` | Engine `withdraw` when an instance exists. Terminal. The number is kept |
| recall | Contractor: `variation:submit` | Only while no step has decided (`RECALL_NOT_ALLOWED`, engine) | Back to `draft` |

Rules:

- **R-VAR-1.** A variation belongs to a main contract. A WSH row cannot name a subcontract (composite foreign key, section 3.2).
- **R-VAR-2.** `hasCost` is true if and only if a `variation_commercial` row exists, and both are written in one service transaction. A property test creates, updates and withdraws at random and compares them. The WSH row's `hasCost` never moves back to false after a quotation exists (the value can be zero, the row stays).
- **R-VAR-3.** The owner's decision is the engine decision with a bound signature. Nothing else sets `approved` on a variation (a static check forbids any other writer of `status = 'approved'`).
- **R-VAR-4.** If the contract has no party with the role `engineer`, the engine template skips the consultant step (`when facts.engineerPresent`), and the owner (or the PMC) is the only approver. The UI says so on the record.
- **R-VAR-5.** The consultant who assesses must hold the contract role `engineer` or `pmc`. A consultant on the project who is not on the contract's party list sees the WSH row (status, time, `hasCost`) and gets 404 for the commercial sub-resource. Such a consultant cannot be assigned a step, because the engine resolves the assignee from the contract's `engineer` role.
- **R-VAR-6.** A variation with `has_cost = false` and `affects_completion = false` (a pure scope or information change) still goes through the chain, because it can change what the owner pays for in the end (a scope change). The owner step is skipped only when `ownerRequired` is false.
- **R-VAR-7.** Time effect is claimed on the variation (`timeEffectDaysClaimed`) and assessed by the consultant (`timeEffectDaysAssessed`). A positive assessed time effect **prompts** an EOT claim (section 6.4). It does not extend the completion date by itself.
- **R-VAR-9.** `timeEffectDaysClaimed` and `timeEffectDaysAssessed` on a variation are information for the Engineer and the owner. No widget, report or port sums them with EOT days. A variation whose time effect should extend the completion date must be linked to an EOT claim (`eot_claim_variation_links`), and the EOT claim carries the entitlement.
- **R-VAR-11.** The register every party sees has no money (section 3.2, R-VAR-10). The status machine above writes the WSH row for every transition and writes the commercial sibling only in the transactions named in the table (early warning with an estimate, submit, assess, owner decision, resubmit). A transition never copies an amount into the WSH row, into an event, into a notification or into the engine's `factsPublic`. The amounts travel in the engine's `commercial` block, which is CON (ADR-0014 D9).
- **R-VAR-8.** Approved variations are exposed to the R2 valuation through a CON read port `ApprovedVariations.forContract(contractId, asOf)`, which returns nothing to a caller who is not a party to the contract. R2's rule R-6 (only `approved` enters an IPC, exactly once) reads `status` and `approved_minor`.

### 5.2 Owner prior approval and emergency instructions

Where the contract's particular conditions require the employer's prior approval (VP-5), the Engineer must not issue the instruction first. The template `05.variation_prior_approval` has one stage: `ownerPriorApproval` (permission `variation:approve`, signature required, outcomes `approved` and `rejected`). It starts when the Engineer starts the instruction and the cause is in `owner_prior_approval_causes`. The facts are the cause, the origin and the location, with an optional estimate in the commercial block. It writes `prior_approval_status` (`not_required`, `pending`, `approved`, `rejected`) on the variation row, a column this design adds to `variations`, and the `issue instruction` guard reads it.

An **emergency** instruction (to protect people or the works) may be issued without prior approval. The Engineer sets `emergency` with a reason, and the engine template `05.variation` gets a step `ownerRatification` (`when facts.emergency`) in front of the assessment, with an SLA of `emergency_ratification_days`. An owner who does not ratify in time is **escalated, never deemed to have approved** (ADR-0014 D5: escalation never approves, and `allow_deemed` is false on a template with a signature). A rejected ratification leaves the record `rejected` with the instruction already issued, which is exactly the state a dispute needs to see.

### 5.3 Subcontract variation

States: `draft`, `submitted`, `under_assessment`, `approved`, `rejected`, `returned`, `withdrawn`. The chain is the template `05.sub_variation`: one step `mainContractorAssessment` (permission `variation:review` and `variation:approve`, assignee role `contractorCommercialManager` in the participant holding `employer` on the **subcontract**, that is the main contractor). The subcontractor submits. The engine instance is a **commercial instance** whose `contractId` is the subcontract, so every comment, form value, work item and notification is CON. The consultant, the PMC, the PQS and the owner never see a step, a work item or a notification (they are not on the subcontract). The main contractor may then pass the change up (section 3.4), which is a separate main-contract variation that follows section 5.1.

**R-SUBVAR-1.** The subcontractor cannot see the main-contract variation the main contractor raised from its change, unless the main contract's `contract_party` list includes it (it does not). **R-SUBVAR-2.** Subcontract time must not fall through the L-039 gap. If `timeEffectDaysClaimed` or `timeEffectDaysAssessed` is greater than 0, `submit` and the assessment decision require a linked WSH `delay_event` (spec 03; time and cause only, `cause_party = subcontractor`, `cause_org_id` the subcontractor), else `422 SUBCONTRACT_DELAY_EVENT_REQUIRED`. The subcontractor or the main contractor can **create** that delay event from the subcontract variation (`POST .../subcontract-variations/{id}/create-delay-event`, which calls the spec 03 delay port in the same transaction with the days and cause and no amount and no text from the subcontract variation). The delay event, not the subcontract variation, is what reaches the consultant, the PMC and the owner. The link (`subcontract_variation_delay_links`) stays CON. The main contractor gets a prompt (notification type `05.sub_variation.delay_prompt`, commercial: no, the prompt carries the delay event only) to consider an EOT claim on the main contract. Test next to T-ISO-8 (T-ISO-8b).

### 5.4 Deviation

```mermaid
stateDiagram-v2
    [*] --> raised: port call or person
    raised --> under_assessment: consultant starts assessment (baseline link present)
    raised --> withdrawn: raiser withdraws
    raised --> superseded: consultant marks duplicate
    under_assessment --> awaiting_owner: consultant recommends, owner step planned
    under_assessment --> accepted: consultant accepts, no owner step
    under_assessment --> rejected: consultant rejects, rework required
    awaiting_owner --> accepted: owner accepts
    awaiting_owner --> rejected: owner rejects
    accepted --> ratified_as_variation: converted to a variation
    accepted --> closed: conditions met, no contract change
    rejected --> closed: rework verified
    ratified_as_variation --> closed: variation decided
    closed --> [*]
    withdrawn --> [*]
    superseded --> [*]
```

| Transition | Who and permission | Guards | Effects |
| --- | --- | --- | --- |
| raise (port) | The calling module, in its own transaction | Idempotent on the unique source key (returns the existing id). No amount crosses the port | `raised`. No number until assessment starts |
| raise (person) | Consultant or contractor: `deviation:create`. The owner side (developer, PMC, PQS) and the subcontractor class: `deviation:create` for `sample_mismatch` only (`403 FORBIDDEN` for any other kind) | Source kind and record exist and are visible (`REFERENCE_INVALID`) | `raised` |
| start assessment | Consultant: `deviation:review` | At least one `departs_from` baseline link or the stated no-baseline-item (`DEVIATION_BASELINE_REQUIRED`) | Allocates `ref`. Computes `ownerRequired`. Starts the engine instance `05.deviation` |
| assess and decide | Consultant: `deviation:review`, with `deviation:approve` for `accepted` | Severity set. SoD | Engine decision |
| owner decision | Owner representative: `deviation:approve` or `deviation:reject` | Signature (section 8.2) | Engine decision. `deviation.decided` |
| convert to variation | Consultant or contractor: `variation:create` and `deviation:review` | `DEVIATION_CONVERSION_NOT_ALLOWED` unless `accepted` | Creates the variation with a link. Status `ratified_as_variation` |
| close | The module, on the linked NCR closing, the conditions action closing, or the variation deciding | `DEVIATION_COST_UNRESOLVED` when `hasCost` and no variation or "no adjustment" reason | `closed` |

**Rules.** **R-DEV-5** A `sample_mismatch` ends in a linked NCR or an accepted decision with its conditions closed (section 4.2a). **R-DEV-1** A deviation that came from an NCR cannot be `closed` while its NCR is open. **R-DEV-2** `accepted_with_conditions` creates an action on the submitting organisation, in My Work, and the deviation cannot be `closed` until it is closed. **R-DEV-3** An accepted deviation that affects an authority-approved drawing creates a task in the authority document process (spec 02 section 2.13.4) and cannot be `closed` before it is done. **R-DEV-4** A deviation approved by the consultant alone, without owner approval, appears on the owner's dashboard as "decided by the consultant" (W40), so the owner always sees every deviation, not only those that wait. The owner cannot reverse such a decision, but may open a new deviation with the same source (a `superseded` link).

### 5.5 Engine templates (registered at boot)

| Template key | Record | Stages | Notes |
| --- | --- | --- | --- |
| `05.variation` | `variation` | `ownerRatification` (when `facts.emergency`), `contractorRelease` (when `facts.contractorReleaseRequired`), `consultantAssessment` (when `facts.engineerPresent`), `ownerApproval` (when owner required) | Serial. Owner step signed with MFA. No deemed outcome |
| `05.variation_prior_approval` | `variation` | `ownerPriorApproval` | Single step |
| `05.sub_variation` | `subcontract_variation` | `mainContractorAssessment` | Commercial instance on the subcontract |
| `05.deviation` | `deviation` | `consultantAssessment`, `ownerApproval` (when owner required) | Owner step signed |
| `05.eot` | `eot_claim` | `consultantDetermination`, `ownerAcceptance` (when owner acceptance required) | Section 6 |

The `ownerApproval` fragment follows ADR-0014 D10, with the policy supplied as `threshold.*` and the public result as `facts.ownerRequired`:

```json
{
  "commercialFacts": ["decisiveMinor"],
  "stages": [
    { "step": { "key": "consultantAssessment", "permission": "variation:review",
        "assigneeRule": { "kind": "role_in_participant", "role": "consultantQs", "contractRole": "engineer" },
        "outcomes": ["approved", "revise_and_resubmit", "rejected"],
        "when": { "eq": ["facts.engineerPresent", true] },
        "constraints": { "actor_not": ["instance.submitter"] } } },
    { "step": { "key": "ownerApproval", "permission": "variation:approve",
        "assigneeRule": { "kind": "role_in_participant", "role": "ownerRepresentative", "contractRole": "employer" },
        "signatureRequired": true, "stepUp": true, "allowDeemed": false,
        "when": { "or": [
          { "eq": ["facts.ownerAlways", true] },
          { "in": ["facts.cause", ["scopeChange", "designChange", "deviationRatified"]] },
          { "gt": ["commercial.decisiveMinor", "threshold.engineerAuthorityMinor"] }
        ] } } }
  ]
}
```

(Illustrative. Cause values are the camelCase wire form. The reserved causes are not typed into the template: the module puts `facts.ownerRequired` and the template reads it, so a contract's reserved list does not need a template version. ADR-0014 D9 forbids a number constant in a template.) **`contractRole`** in the assignee rule is an extension this design requests of ADR-0014 (section 13): resolve the assignee from the contract's party list, so a consultant who is on the project but not on the contract is never assigned.

## 6. EOT claim record

### 6.1 Tables

**`eot_claims`** (class WSH). `contract_id` and `contract_kind = 'main'` (as `variations`), `ref` (`EOT-{CTR}-{SEQ:3}`), `title_en`, `title_ar`, `status`, `cause_party` (the **canonical delay cause set** ruled by the leader: `owner` (the owner and the developer are one party type), `consultant`, `main_contractor`, `mep_contractor`, `subcontractor`, `supplier`, `authority`, `neutral`, `unknown`. There is **no `mixed`**: concurrent causes are separate rows, rule R-EOT-8), `neutral_cause` (`weather`, `force_majeure`, `other`, required when `cause_party = neutral`), `days_claimed` integer, `days_determined` integer NULL, `days_accepted` integer NULL, `notice_served_on` date NULL, **`notice_served_to` text NULL (`employer`, `engineer` or `both`, defaults to `both` in the UI, CHECK: not null when `notice_served_on` is set)**, `notice_clause_ref` text NULL (CHECK: given when `notice_served_on` is set; the date is not after today in the UAE), `contract_notice_id` uuid NULL (reserved: the R2 `contract_notice` record, E-15, is the proof of service; no FK), `entitlement_clause_ref` text NULL (the contract clause the claim relies on), `climatic_data_ref` text NULL (weather claims), `has_cost` boolean, `owner_acceptance_required` boolean, `workflow_instance_id`, `workflow_cycle`, `decided_at`. `days_*` are time (S0). No amount.

**`eot_claim_commercial`** (class **CON**): `eot_claim_id` (PK, composite FK), `contract_id NOT NULL`, `currency`, `cost_claimed_minor` NULL, `cost_assessed_minor` NULL, `cost_accepted_minor` NULL, `basis_note`, `lang`. In R1 the amounts are entered by hand. The R2 formulas (spec 05 section 6.5) fill them in later.

**`eot_claim_weather_observations`** (class WSH): `eot_claim_id`, `weather_observation_id` NULL, `dsr_id` NULL (at least one), `evidence_class` (`provider` or `manual`, copied from the daily-log weather basis). Weather observations and daily reports are WSH rows of the site module, so the evidence is time and fact only.

**`eot_claim_delay_links`** (class WSH): `eot_claim_id`, `delay_event_id`, `days_attributed` integer NULL. **`eot_claim_variation_links`** (class WSH): `eot_claim_id`, `variation_id`, `relation` (`results_from`, `supports`). Both links are time and record ids only.

### 6.2 States and chain

```mermaid
stateDiagram-v2
    [*] --> draft: create
    draft --> notice_served: record the notice (date and clause)
    draft --> submitted: submit (notice optional in R1)
    notice_served --> submitted: submit detailed claim
    submitted --> under_assessment: engine opens consultant step
    under_assessment --> determined: consultant determines days
    determined --> awaiting_owner: owner acceptance planned
    determined --> accepted: no owner step
    awaiting_owner --> accepted: owner accepts
    awaiting_owner --> rejected: owner rejects
    under_assessment --> rejected: consultant rejects
    under_assessment --> returned: more information
    returned --> submitted: resubmit (cycle n+1)
    rejected --> submitted: resubmit
    draft --> withdrawn: withdraw
    accepted --> [*]
    withdrawn --> [*]
```

`accepted` is the end in R1. The R2 additions are the `notice_period_elapsed` indicator (never a state, never blocking, section 1.4), `applied` (completion date revised, E-45) and the dispute link are added later and do not change the R1 rows.

**Rules.** **R-EOT-1** A claim needs a basis: at least one linked delay event or one linked variation, else `422 EOT_BASIS_REQUIRED`. (This settles spec 05 question Q-T18 for R1: a claim with no delay event and no variation is refused. A claim driven by a variation links that variation.) **R-EOT-2** `daysClaimed` is an integer from 1 to 3650, `daysDetermined` from 0 to 3650 (`EOT_DAYS_INVALID`). **R-EOT-3** If a linked delay event has `cause_party` `main_contractor`, `mep_contractor` or `subcontractor`, the consultant's view shows "contractor-side cause linked". The system **records and shows** it and does not decide entitlement, as in the progress design. **R-EOT-4** The owner's acceptance needs a signature (proposed to the signatures design, section 8.2). **R-EOT-5** An accepted claim sets `days_accepted` and, in the same transaction, **appends an entry to the contract-date ledger** (section 6.3a). That entry is the record of the revised contractual completion date. Moving the schedule baseline and the bond and policy tasks stay R2. **R-EOT-8** A claim relies on delay events of **one** cause only. Linking delay events whose `cause_party` differ is `422 EOT_MIXED_CAUSES`, and concurrent causes are raised as **separate claims** (one per cause), each linked to the shared delay events it relies on. This keeps the responsible party unambiguous and leaves concurrent-delay apportionment to R2. `neutral` carries `neutral_cause` (`weather`, `force_majeure` or `other`). The set is the one the progress design and the delay record use.
**R-EOT-7** A claim whose cause is weather (`cause_party = neutral`, `neutral_cause = weather`) needs a **weather basis**: the contract clause (`entitlementClauseRef`), a climatic-data reference (`climaticDataRef`, the data the Employer made available or that is published for the site, 2017 sub-clause 8.5(c)) and at least one observation or daily-report id, else `422 WEATHER_BASIS_REQUIRED`. **Ordinary weather is not a ground by default:** weather is offered as a ground only when the contract's approval policy has `eot_weather_ground_enabled = true` and an `adverse_weather_clause_ref` (section 3.5), else `422 WEATHER_GROUND_NOT_CONFIGURED`. Any cost entered on a weather-caused claim returns the advisory `warnings: [{ "code": "WEATHER_TIME_ONLY", "message": "Time only, no cost entitlement unless the contract says so" }]` and shows it in the UI. It is a warning and never blocks, because the system does not decide entitlement. **Authority and utility delay** (public authorities and private utilities such as DEWA, FIDIC 2017 sub-clause 8.6) is the `authority` cause party and carries the `authority_kind` of the delay event. **R-EOT-6** The notice date, the party it was served on (`noticeServedTo`) and the clause are **user entered values**, never checked against a period in R1, and the UI says "notice period not checked". The `contract_notice_id` hook lets R2 attach the proof of service (E-15) without changing these rows.

### 6.3 The link to delays and the responsible party

The claim is the other half of the link the progress design left open. `DelayClaimLinks.forDelays(delayEventIds, viewer)` (PR #75 section 4.5) is provided here. It reads `eot_claim_delay_links` and `variation_delay_links` and returns, for each delay event, the linked records as `{ kind, recordNumber, status, daysClaimed, daysAwarded }`. It reads WSH rows only, so the result is time only and the same for every viewer who can see the delay. A subcontract variation is never in it (its link is CON). When a delay is open longer than the project's `claim_link_working_days` with no link, the progress alert `delay.open_without_claim` fires, and this module is what makes that rule evaluable.

### 6.3a Contract-date ledger (owned here, with spec 05)

This design, together with spec 05, **owns the contract-date ledger**: the contract completion date and every approved adjustment to it. Spec 03 and the progress design (PR #75) **read** it and never write it.

**`contract_date_entries`** (class WSH, insert-only, no money): `contract_id` (main contract, composite FK as `variations`), `seq` (per contract, gap-free, `UNIQUE (contract_id, seq)`), `kind` (`initial`, `eot_accepted`, `correction`), `date_before` NULL, `date_after`, `days_delta` (integer, equals the accepted days for `eot_accepted`), `eot_claim_id` NULL (required for `eot_accepted`), `reason`, `entered_by`, `entered_at`. A trigger refuses `UPDATE` and `DELETE`, so history cannot change. A correction is a new entry with a reason, never an edit. **Writer rule:** the single writer takes `SELECT ... FOR UPDATE` on the main contract row before it computes `date_before` (the `date_after` of the latest entry) and the next `seq`, so two concurrent appends are serialised and cannot both read the same latest entry. `UNIQUE (contract_id, seq)` is the backstop: a writer that skipped the lock fails with a unique violation instead of forking the date chain.

- **`initial`** is entered by the employer side (a participant holding `employer`, `pmc` or `administrator` on the contract, with `contract:edit`) in R1, because the contract terms (E-41) arrive in R2. In R2 it is written from the contract term register and the manual entry becomes a correction.
- **`eot_accepted`** is appended by this module in the transaction that closes an accepted EOT claim (the deciding actor is a contract party). `date_after = date_before + days_accepted` (calendar days, the contract states otherwise only in R2 terms).
- The current completion date is the `date_after` of the latest entry. A contract with no `initial` entry shows "contract date not set", and the ledger refuses an `eot_accepted` entry without one (`422 CONTRACT_DATE_NOT_SET`).

**Read interface** (provided): `ContractDates.get(viewer, { projectId, contractId?, asOf? })` returns `{ contractId, initialCompletionDate, currentCompletionDate, adjustments: [{ seq, kind, eotRef?, daysDelta, dateAfter, decidedAt }] }`. It reads WSH rows only, has dates and days and **no amount**, and is the same for every viewer who can see the project. `GET /v1/projects/{projectId}/contract-dates` and `.../contracts/{contractId}/dates` expose it (gated by **project view**, because the ledger is WSH and carries no amounts; it is not gated by `eot_claim:view`). Event `contract_date.adjusted.v1` (`contractId`, `seq`, `daysDelta`, `dateAfter`, `eotClaimId`) feeds the progress module's handover countdown and timeline adherence. The progress module reads the ledger instead of keeping its own contract date.

### 6.4 Prompts between records

All prompts are **suggestions**. A person raises the record.

| Trigger | Prompt | Mechanism |
| --- | --- | --- |
| A delay event is confirmed with a cause party other than the contractor | "Raise an EOT claim?" to the contractor's commercial manager | Event `delay_event.logged.v1` consumed by the planner (section 9.4) |
| A variation assessed with a positive time effect | "Raise an EOT claim?" | Hook on the assessment step |
| An answered RFI or issued instruction with a cost or time effect flag (E-12, E-14) | "Raise a variation?" | Existing events. This module only registers the notification type |
| A minuted decision with `contractual_flag` and `has_cost` (E-26) | "Raise a variation?" | As above |
| An accepted deviation with `hasCost` | "Convert to a variation" | Section 4.4 |

### 6.5 Worked example: heavy rain

1. Heavy rain on a Monday stops concrete work for six hours. The site engineer records a hindrance of category `weather` in the daily log (PR #79), with the hourly weather observations and photos.
2. The progress module proposes a delay event with `cause_party = neutral`, `neutral_cause = weather` (PR #75 section 4.5). A person confirms it. The consultant, the PMC and the owner see the delay and its time, with no amount. The contractor's commercial manager gets the prompt "Raise an EOT claim?".
3. After three more days of rain the contractor creates an EOT claim `EOT-CTR1-001`, links the four delay events, enters the notice date and the clause reference, claims 4 days and, if the contract allows, a cost. The WSH row shows `hasCost = true`. The CON row holds the amount. The consultant (named `engineer`) sees both. A consultant who is not named `engineer` sees the days and the status.
4. The consultant determines 3 days (the first stoppage was shorter than the contract's adverse-weather threshold, a rule that arrives with contract terms in R2, so in R1 the consultant decides by judgement and records the reason). The owner is on the plan because `eot_owner_acceptance_required` is true by default. The owner signs.
5. The claim is `accepted` with `days_accepted = 3`. The same transaction appends a ledger entry that moves the contractual completion date by 3 days. The dashboards show "3 days awarded" and the new date. Moving the schedule baseline and the bond and policy tasks is R2.
6. If the rain also forced the Engineer to instruct protection of the excavation, that instruction is a **variation** with `cause = change_after_weather_delay`, a delay link, and its own chain. The weather itself stays a time-only matter. The design never turns weather into money by itself (VP-4).

## 7. Owner approvals: one queue

### 7.1 What it is

One list of everything that waits for the owner: variation approvals, variation prior approvals, emergency ratifications, deviation approvals and EOT acceptances. It is **not a new table**. It is a read over the ADR-0015 work items, which the engine writes in the same transaction as the step change.

- Open steps of the owner kind produce a work item **per candidate** (ADR-0014 D7). A step on a commercial instance produces a row in `work_item_con` (with `contract_id NOT NULL`), any other a row in `work_item`. The read is through the `work_item_all` view (`security_invoker`, `UNION ALL`, R9), so each row's own policy applies and a non-party gets nothing from the CON half.
- The module registers a `WorkItemSource` for its record types (ADR-0015 D3), with `listOpenAssignments` so the projection can be rebuilt and compared.
- A work item **title is a controlled string** built from the record type and the reference ("Variation VAR-CTR1-004: approval"), and never carries an amount or the user's text (ADR-0014 D7).

### 7.2 The read

`GET /v1/projects/{projectId}/owner-approvals?scope=mine|organisation&kind=variation,deviation,eot_claim,prior_approval&overdue=true&cursor=...` returns a keyset page. A row:

```json
{
  "workItemId": "...",
  "recordType": "variation",
  "recordId": "...",
  "ref": "VAR-CTR1-004",
  "title": "Variation VAR-CTR1-004: approval",
  "stepKey": "ownerApproval",
  "cause": "scopeChange",
  "hasCost": true,
  "timeEffectDaysAssessed": 5,
  "severity": null,
  "causePartyOfDelay": null,
  "dueAt": "2026-12-10T14:00:00Z",
  "overdue": false,
  "ballInCourtSince": "2026-12-07T09:12:00Z",
  "assessedBy": { "organisationId": "...", "name": "..." },
  "amount": { "amountMinor": 1250000, "currency": "AED" }
}
```

`amount` appears **only when the caller's participant is a party to the contract** (the owner is, as `employer`), by a `LEFT JOIN` to the CON half under the caller's session. For anyone else it is absent, not masked (the omit-not-mask rule of ADR-0015). The sort, the filters and the cursor use WSH and work-item columns only, never an amount (conventions section 7.8). The list is capped at 99+ for counts.

`GET /v1/projects/{projectId}/owner-approvals/summary` returns the counts (waiting, overdue, oldest age in working days, by record type) over the same read. It feeds the owner's dashboard widget W41.

### 7.3 Who is "the owner"

The step's assignee rule is `role_in_participant` with the contract role `employer` (the developer's representative). Where the contract delegates authority to the PMC or the PQS (`contract_party_authority.approval_limit_minor`, a CON table), the PMC's users are added as candidates for items **within the delegated limit**, evaluated in the submitter's session at start (the limit is CON, the submitter is a contract party). The queue's `scope=organisation` shows what any user of the caller's organisation could act on. The first decision wins and the others' items close (ADR-0014 D7). `contract_party_authority` is defined in ADR-0005 Amendment 4 (PR #62), which is not yet on `main`. **If it is not on `main` when slice V5 starts, PMC and PQS delegation is out of R1** and only the users of the `employer` participant are candidates (OQ-4).

### 7.4 Approve or reject

The owner opens the record, reads the consultant's assessment (CON, allowed), and decides through the engine route `POST /v1/projects/{projectId}/workflow/steps/{stepId}/decisions` with `outcome`, `comment` (required for `rejected` and `revise_and_resubmit`) and `signatureEventId`, plus `Idempotency-Key` and `If-Match`. The signature flow (challenge, step-up, commit) is the signatures design's. A decision on a commercial instance stores its comment on the CON side (`workflow_decision_text_commercial`), so the consultant, who is not necessarily on the contract, sees only that a comment exists. There is **no bulk approve** in R1 (OQ-5): each decision is signed over exactly what the owner saw.

## 8. Attachments, signatures and documents

### 8.1 Attachments (L-016, ADR-0007)

Every record takes attachments. The rules that follow from L-039:

- **A quotation, a rate build-up or any file that holds a price is a price-bearing attachment** and attaches to the **CON** row (`variation_commercial`, `subcontract_variations`, `eot_claim_commercial`, `deviation_commercial`). The submitter confirms `priceBearing` for every file before submission (as the document-control design 2.5.6 does), else `422 FILES_UNCLASSIFIED`. A price-bearing link is contract-scoped whatever its parent's class, by the ADR-0007 amendment the leader tracks (the dependency D-1 of the document-control design). Until that amendment is on `main`, a priced attachment on this module's records is refused with `422 PRICING_NOT_AVAILABLE`.
- Drawings, sketches, photos, the Engineer's instruction PDF, test reports and the deviation evidence attach to the **WSH** row and are visible to the project.
- The attachment list, count, total size, archive and ETags a non-party sees are computed over visible files only, so a priced file leaves no trace (named test T-ATT-1).
- A variation's baseline links name sheets (WSH ids and hashes). A deviation's evidence is a normal attachment.

### 8.2 Signatures (U-14, PR #72)

| Decision | Signed by | MFA | Status |
| --- | --- | --- | --- |
| Owner approval of a variation (including prior approval and ratification) | Owner representative or delegated PMC | Yes | In the signatures design row 05 for `variation:approve` |
| Owner approval of a deviation | Owner representative | Yes | **New request** to the signatures design: add the row (a deviation changes what the owner paid for, VP-7) |
| Owner acceptance of an EOT | Owner representative | Yes | **New request** |
| Consultant assessment of a variation or determination of an EOT | Consultant | No | **New request**, default basic signature, because it is the Engineer's determination. A project setting may turn it off |

On a variation under a lump-sum contract (VP-6), the signed snapshot **includes the contractor's own quotation entry and the hash of the cost-entry ledger up to that entry**, so the owner's authorisation and the contractor's agreed increase are bound to one signed object. For a measured (unit-rate) contract, Article 828(1) turns on a notice to the employer of the expected increase, so the early warning and the EOT notice record who they were served on (`earlyWarningServedTo`, `noticeServedTo`, defaulting to `both`). Counsel to confirm that this evidence is enough.

The signature binds the record's canonical snapshot hash, its version and its attachment hashes at the time of signing. On a commercial instance the snapshot includes the CON row, and the signature evidence is CON for the same reason (signatures design section 4.8). A record edited after approval is impossible in these templates (the record is locked after a terminal outcome), so a signature and its record cannot drift.

### 8.3 Documents (ADR-0017)

| Document | Template | `commercialScope` | Notes |
| --- | --- | --- | --- |
| Variation register (project) | `variation-register` | `none` | The `variations` table only (R-VAR-10). Status, time, `hasCost`. No subcontract variation, because that is a CON record. Everyone with `variation:view` and `report:export` |
| Variation register with amounts | `variation-register-priced` | `contract` | One contract. Only parties of that contract. Watermarked with user and time (spec 05 section 3.3) |
| Variation notice and variation order | `variation-order` | `contract` | The rendition of the approved variation with the signature block (signatures design 5.4). A rendition inherits CON from the record |
| Deviation register and deviation notice | `deviation-register`, `deviation-notice` | `none` | WSH only. A deviation's commercial half is never in it |
| Deviation with cost | `deviation-priced` | `contract` | |
| EOT claim record | `eot-claim-record` | `none` | Time only. The R2 bundle (`eot-claim-bundle`) is `contract` |

The loaders register the tables they read. A build-time test fails any `none` template whose loaders include a CON table, or any `contract` loader without a `contractId` argument (ADR-0017 D7). A contract-scoped job is under `/v1/projects/{projectId}/contracts/{contractId}/...`, so a non-member gets 404.

## 9. Integration: events, ports, notifications and audit

### 9.1 Events produced (ADR-0013, thin)

All events are versioned, carry ids, codes, dates and counts only, and every field is annotated S0 or S1. **No amount, no comment, no free text and no id of a CON row appears in a WSH event** (R7). At most `hasCost`. The aggregate is the record, with its `aggregate_version`.

| Event | Class | Payload | Consumers |
| --- | --- | --- | --- |
| `variation.created.v1` | WSH | `variationId`, `contractId`, `origin`, `cause`, `status`, `hasCost` | Dashboards read model, search |
| `variation.status_changed.v1` | WSH | `variationId`, `from`, `to`, `hasCost`, `ownerApprovalRequired`, `timeEffectDaysClaimed`, `timeEffectDaysAssessed` | Dashboards, planner (section 9.4), progress alerts |
| `variation.approved.v1` (alias E-44 `vo.approved`) | WSH | `variationId`, `contractId`, `hasCost`, `timeEffectDaysAssessed` | R2: specs 07, 06 and 03. The amount is fetched through `ApprovedVariations.forContract`, which is contract-scoped |
| `variation.rejected.v1` | WSH | as above | Planner |
| `subcontract_variation.status_changed.v1` | **CON** | `subcontractVariationId`, `contractId`, `from`, `to` | Only consumers that run under `contract_party` scope: the planner for commercial types and the main contractor's read model. It is **never** consumed by a project-wide consumer (dashboards, search), because the envelope itself reveals that a priced subcontract change exists. A fitness test lists the consumers per CON event |
| `deviation.raised.v1`, `deviation.status_changed.v1` | WSH | `deviationId`, `sourceKind`, `severity`, `category`, `status`, `hasCost`, `ownerApprovalRequired` | Dashboards (W40), planner |
| `deviation.decided.v1` | WSH | `deviationId`, `decision`, `decidedByOwner`, `hasCost`, `resultingVariationId?` | Document control (to close the review comment), quality (to close the NCR link), dashboards |
| `eot_claim.status_changed.v1`, `eot_claim.decided.v1` | WSH | `eotClaimId`, `status`, `causeParty`, `daysClaimed`, `daysDetermined`, `daysAccepted`, `hasCost` | Progress module (claim links), dashboards, planner |
| `contract_date.adjusted.v1` | WSH | `contractId`, `seq`, `daysDelta`, `dateAfter`, `eotClaimId` | Progress module (countdown and adherence), dashboards |
| `eot.applied.v1` (E-45) | WSH | | **R2** (baseline revision, bond and policy tasks). Not produced in R1 |

The R2 E-44 and E-45 names stay as the integration map has them. R1 publishes E-44 and adds the other names to the map (section 13).

### 9.2 Events consumed

| Event | From | Use |
| --- | --- | --- |
| E-12 `rfi.answered.v1` (`costImpactFlag`, `timeImpactFlag`), E-14 `instruction.issued.v1` (`effectFlags`), E-26 `minutes.approved.v1` (`hasCost`, contractual decisions) | Specs 02 and 03 | Notification prompt "Raise a variation?" to the contractor. No record is created |
| E-23 `delay_event.logged.v1` and `delay_event.status_changed.v1` | Spec 03, progress design | Prompt "Raise an EOT claim?". Keeps the delay snapshot on the claim's read model |
| E-31 `ncr.closed.v1` | Spec 04 | Closes a deviation of source `unapproved_site` (rule R-DEV-1) |
| `workflow.closed.v1`, `workflow.returned.v1`, `workflow.step_opened.v1`, `workflow.replanned.v1` | ADR-0014 | The record state handler maps the engine state to `status` and publishes the record's own events. Handlers are idempotent (ADR-0013 inbox dedupe) |
| `document.ready.v1` (E-04) | Attachments | Releases the submit guard "all files ready" |
| `contract_party` changes (participant added or removed) | Tenancy | Re-resolves candidate assignees of open steps. Out of R1 scope if the contract's parties are fixed at contract creation (OQ-4) |

### 9.3 Ports

| Port | Direction | Contract |
| --- | --- | --- |
| `DeviationRegister.raise(tx, input)` | **Provided** (requested by documents CR-13 and quality T-11) | Below |
| `DelayClaimLinks.forDelays(delayEventIds, viewer)` | **Provided** (requested by the progress design, Q-13) | Time only, WSH rows only (section 6.3) |
| `ApprovedVariations.forContract(contractId, asOf)` | **Provided**, R2 consumer | CON-filtered: returns nothing to a non-party. Rows: `variationId`, `ref`, `approvedMinor`, `currency`, `decidedAt`, `timeEffectDaysAssessed` |
| `OwnerApprovals.summary(viewer, projectId)` | **Provided** | Counts for W41. Same read as section 7.2 |
| `NumberingService.allocateNumber` | Required | Section 3.1. Needs counters for CON record types to be CON (section 13) |
| `WorkflowEngine` (`start`, `resubmit`, `recall`, `withdraw`), `WorkItemSource`, `registerNotificationType` | Required | ADR-0014, ADR-0015 |
| `Contracts.forParticipant(participantId, projectId)` | Required (spec 05, same module) | Resolves the contract under which a participant performs, for `deviation_commercial` |
| `SignatureService` | Required | Sections 5.1 and 8.2 |
| `DocumentJobs.submit` with `commercialScope` | Required | ADR-0017 |
| `Blockers` and `record_link` | Required | A variation or EOT claim links to a blocker from **its own side** with `record_link`. The blocker keeps no id of a CON record (blocker design 2.4) |
| `SiteDelayEvidence.query`, `WeatherDays.query` (P-11) | Required, R2 | The R2 claim pack. R1 shows linked delay events and their evidence ids only |

```ts
interface DeviationRegister {
  raise(tx: Tx, input: {
    sourceKind: 'submittal_review' | 'unapproved_site' | 'technical_query' | 'sample_mismatch'
              | 'substitution_request' | 'value_engineering'
    sourceRecordId: string            // submittal, NCR, RFI or instruction id
    sourceRevisionNo?: number         // submittal revision
    specSectionRef?: string
    baselineItemIds?: string[]        // frozen baseline_set_items
    approvedSampleRevisionId?: string // sample_mismatch: the approved sample revision
    severity: 'minor' | 'major' | 'critical'
    category?: string
    wbsNodeId?: string; locationId?: string; disciplineId?: string
    ncrId?: string
    hasCost?: boolean                 // a flag only. No amount crosses the port
  }): Promise<{ deviationId: string; created: boolean }>
}
```

The port runs in the **caller's transaction** and under the caller's party context. It takes `raisedByParticipantId` and `raisedByOrgId` from that context and never from the input. It is idempotent on the unique source key of section 4.2, returning `created = false` and the existing id on a repeat, so a retry job (the quality design's fallback) cannot duplicate. For `sample_mismatch` the key is the approved sample revision **plus the location**, restricted to deviations that are not `closed`, `withdrawn` or `superseded`: a second location is a new deviation, and the same finding after `closed` opens a new one. A `sample_mismatch` call without `locationId` is `422 DEVIATION_LOCATION_REQUIRED`. It writes **only the WSH row** and its links. A caller that wants a cost effect recorded does it through the REST commercial sub-resource, under a contract the caller is party to. Until this module ships, callers use a null implementation and keep their flag (the document-control and quality designs both say this).

### 9.4 Notifications (ADR-0015)

Producers register types and never send. A type that can carry commercial content sets `commercial: true` and declares only `recipientsFrom: contract_party`, so startup fails if such a type could reach a consultant or client who is not a party (ADR-0015 D4).

| Type | Trigger | Recipients | Commercial |
| --- | --- | --- | --- |
| `05.variation.instruction_issued` | Instruction issued | Contractor's commercial manager and handler | No (scope and flags only) |
| `05.variation.proposal_submitted` | Proposal submitted | Consultant's assessors on the contract | Yes |
| `05.variation.awaiting_owner` | Owner step opens | Owner representative (and delegated PMC) | Yes |
| `05.variation.decided` | Approved, rejected or returned | Contractor, consultant, owner on the contract | Yes |
| `05.variation.status_public` | Any status change, no money | Project members who hold `variation:view` and a stake (assigned location or trade), not the amount | No |
| `05.variation.prompt_from_flag` | E-12, E-14 or E-26 flag | Contractor's commercial manager | No |
| `05.deviation.raised` | New deviation | Consultant assessors, the contractor's handler | No |
| `05.deviation.awaiting_owner`, `05.deviation.awaiting_owner_priced` | Owner step opens | Owner representative | No, and **Yes** for the priced variant. The module picks the type from the instance's `hasCommercial` |
| `05.deviation.decided` | Decision | Raiser, contractor handler, owner | No |
| `05.eot.prompt_from_delay` | A delay event with a cause other than the contractor | Contractor's commercial manager | No |
| `05.eot.awaiting_owner`, `05.eot.awaiting_owner_priced` | Owner step opens | Owner representative | As for deviations |
| `05.eot.decided` | Decision | Contractor, consultant, owner | No (days only) |
| `05.sub_variation.submitted`, `05.sub_variation.decided` | Subcontract variation | The parties of the subcontract | Yes |

Register notifications read only the WSH row (R-VAR-10). The only type that reaches project members who are not contract parties is `05.variation.status_public`, and it renders status, cause, location and time, never an amount, a quotation or `hasCost` detail beyond the flag. Every type marked Commercial above reads the sibling and goes to contract parties only.

Class `assignment` is mandatory for the owner step. Reminders at 80% of the SLA and breach notices follow the ADR-0015 classes. The engine decides when, the notification module delivers. Escalation of an overdue owner step goes to the next target in the template and never approves.

### 9.5 Audit

Every state change, link change, policy change, export and CON read of an exported file writes `audit.record(tx, event)` in the same transaction, and a failed audit write fails the action (Standards section 4, threat model T-28). Entries hold identifiers and hashes only (spec 01 R-37). Names:

- `variation.created`, `.early_warning_served`, `.prior_approval_requested`, `.instruction_issued`, `.proposal_requested`, `.proposal_submitted`, `.resubmitted`, `.recalled`, `.withdrawn`, `.decided`, `.link_added`, `.link_removed`, `.commercial_written`, `.exported`;
- `subcontract_variation.*` with the same verbs and passing up: `.passed_up`;
- `deviation.raised`, `.assessment_started`, `.decided`, `.converted`, `.closed`, `.superseded`, `.withdrawn`, `.link_added`;
- `eot_claim.created`, `.updated`, `.notice_recorded`, `.submitted`, `.decided`, `.withdrawn`, `.link_added`. A served notice that is corrected is `.notice_recorded` again. An entry carries the hash of the changed values before and after, not the values;
- `approval_policy.changed` (with the hash of the old and the new row, never the amounts), `approval_policy.read_denied`;
- the engine's `workflow.*` entries (ADR-0014 D7), including `workflow.replanned` with the old and new step lists and no amounts.

An entry about a CON record carries its `contract_id`, and the audit view filters it by `contract_party`, so a consultant's audit view of a variation shows the WSH events and not the `commercial_written` entries of a subcontract.

## 10. Tests

The suite follows the dashboards design's fixture: one tenant, one project, with the nine R1 viewer participants (developer, PMC, cost consultant, lead consultant named `engineer`, supervision consultant **not** named `engineer`, main contractor, nominated subcontractor, domestic subcontractor A, domestic subcontractor B). Two contracts: the main contract (employer developer, contractor main contractor, roles `engineer` for the lead consultant, `pmc`, `pqs`) and a domestic subcontract (employer main contractor, contractor subcontractor A). Each test names a **sentinel amount** (for example 7,654,321.09) and a **sentinel organisation name** and asserts they appear nowhere they must not.

### 10.1 Isolation tests (the ones the owner will ask about)

| ID | Test | Expectation |
| --- | --- | --- |
| T-ISO-1 | Seed a main-contract variation with a quotation and an assessment. Request it as each viewer: every list, detail, commercial sub-resource, cost entries, search result, work item, notification, audit view, export and dashboard widget | The **owner** (employer), the **PMC** and the **PQS** see the amounts. The **lead consultant named `engineer`** sees them. The **supervision consultant not named `engineer`** sees the WSH row and gets **404** on the commercial sub-resource and **no** `amount` field anywhere. Subcontractors get the WSH row and no amount |
| T-ISO-2 | The owner (client) reads main-contract amounts | Yes, through the commercial record: the priced list (`GET C/variation-register/amounts`), the commercial panel of the detail (`GET C/variations/{variationId}/commercial`), the queue row, widget W15b and the signed PDF. **Not** through the register (T-ISO-12), whose rows are the same for the owner as for everyone else. A test fails if the owner's amount is missing from those places, because hiding the owner's own price is also a defect |
| T-ISO-3 | Seed a subcontract variation with a sentinel price and a delay link. Request it as the consultant, the PMC, the PQS, the owner, the other subcontractors and the NSC | **404** by id (path), **absent** from every list and from the register (which reads `variations` only), `422 REFERENCE_INVALID` by body id, absent from search, My Work, notifications, audit, dashboards, counts and totals, with no change in any count or ETag whether or not the subcontract variation exists. The subcontractor and the main contractor see it |
| T-ISO-4 | No WSH row carries an amount. (a) The registry fitness test lists every table of this module and fails a WSH or GRT table with a `*_minor` or `currency` column. (b) A response-schema test fails any WSH endpoint whose JSON contains a key ending in `Minor`. (c) An event-schema test does the same for events | Pass. A mutation that adds `quotedMinor` to the WSH row fails (a), (b) and (c) |
| T-ISO-5 | `hasCost` invariant: a property test runs random create, quote, withdraw and resubmit sequences | `has_cost` equals the existence of the CON row after every step. A mutation that writes the WSH row first and fails the CON write inside the transaction leaves neither row |
| T-ISO-6 | A WSH `variations` row cannot be created for a subcontract (composite FK), and a `variation_commercial` row cannot name a contract different from its parent | Both rejected by the database |
| T-ISO-7 | Passing up a subcontract variation. Compare the new main-contract rows with the subcontract row | Only the title and cause are copied. No amount, no justification, no id of the subcontract row. The owner sees the main contractor's own figure and cannot discover the subcontract price. A mutation that copies `quoted_minor` fails |
| T-ISO-8 | The delay reaches the chain. Create a delay event attributed to a domestic subcontractor with a linked subcontract variation | The consultant, the PMC and the owner see and are notified of the **delay** (days, cause party, no amount) and `DelayClaimLinks.forDelays` returns the same list for every viewer without the subcontract variation |
| T-ISO-8b | A subcontract variation with `timeEffectDaysClaimed > 0` and no delay event | `422 SUBCONTRACT_DELAY_EVENT_REQUIRED` on submit. After `create-delay-event` the consultant, the PMC and the owner see the delay (days, cause party, no amount) and the main contractor gets the prompt. A mutation that lets a subcontract variation with days submit without a delay event fails |
| T-ISO-9 | Owner queue as the owner, the PMC (non-party on a given contract) and the consultant | The owner sees items with `amount`. The PMC sees an item for a contract it is not on without `amount` and with `hasCost`. The consultant sees no owner step (not assignee, and the queue endpoint needs `approval_step:review`) |
| T-ISO-10 | The cross-contract matrix of Amendment 4 over `variation_commercial`, `subcontract_variations`, `eot_claim_commercial`, `deviation_commercial`, `variation_cost_entries` and `contract_approval_policies` | Each participant tries select, insert, update and delete on each row of each contract. Expected: rows, `404`, `422`, `403` as Amendment 4. Repeated under PgBouncer transaction pooling with one server connection |
| T-ISO-11 | An aggregate test: total of approved variations by contract on the dashboard widget as the consultant not on the subcontract | The total never includes a subcontract amount, and no figure changes when a subcontract variation is added (AC-73) |
| T-ISO-12 | The register is money-free (U-65). Seed a main-contract variation with a sentinel quotation, a sentinel estimate and a sentinel assessment, then read every register path as the owner, the PMC, the lead consultant named `engineer`, the supervision consultant, the contractor and a subcontractor: the list, the detail, `GET P/variation-register`, the `variation-register` export, W15a and its rollup, the `variation.*` events, the `05.variation.status_public` notification, the search index and the owner's brief | No sentinel and no `*Minor` key appears on any of them for **any** viewer, **including the owner and the contract parties**: they read amounts only through `GET C/variations/{variationId}/commercial` and `GET C/variation-register/amounts`. A static check lists the tables each register read path touches and fails if one is a CON table. A mutation that adds a join to `variation_commercial` in the list query, or `quotedMinor` to an event, fails the test. Serving an early warning with an estimate leaves the register row unchanged except `hasCost` |

### 10.2 Behaviour tests

- **Owner rule.** A truth table of at least 40 rows over `owner_approval_always`, the reserved causes, `emergency`, `decisiveMinor` below, equal and above the authority, a null authority, `hasCost`, and a negative (omission) amount. A mutation that changes `>` to `>=`, drops the `abs`, or reads `quoted` instead of `max(quoted, assessed)` fails. **Fail closed:** a contract with no policy row sends every item to the owner.
- **Re-plan.** The assessment lowers the value below the authority and the contractor's quotation was above it: the owner step stays (OQ-3). The assessment raises it above: the owner step is added and the event `workflow.replanned` carries no amount.
- **Chain.** Consultant steps are skipped when no `engineer` is on the contract. The assessor cannot be the submitter (`SEGREGATION_OF_DUTIES`). A consultant not on the contract cannot be assigned. The owner decision without a signature is `422 SIGNATURE_REQUIRED`, without a fresh login `401 STEP_UP_REQUIRED`. A signature bound to another record is refused.
- **CON write rule.** T-CON-W: every CON table of this module is written from a non-party session, from a party of another contract, and from a database role that is not registered. Each write fails. A mutation that widens a job role to write CON, or that moves a hook out of the actor's transaction, fails the test. No job role is registered by this design.
- **Contract dates.** An accepted EOT appends exactly one ledger entry in the same transaction and a failed append rolls the decision back. History cannot be updated or deleted. The progress module's countdown reads the ledger. `CONTRACT_DATE_NOT_SET` blocks an accepted claim until an `initial` entry exists.
- **Concurrency.** Two owners decide at once: one wins, the other gets `409 STALE_VERSION` or `STEP_NOT_OPEN`. A recall against a decision: exactly one wins. The same `Idempotency-Key` twice returns the first response, a different body with the same key is `422 IDEMPOTENCY_KEY_REUSED`. 50 parallel submissions allocate 50 consecutive numbers with no gap, and a rolled back submit leaves the counter unchanged.
- **Prior approval.** `issue instruction` without an approval is `422 OWNER_PRIOR_APPROVAL_REQUIRED`. With `emergency` it passes and an `ownerRatification` step opens. An unratified emergency escalates and is never deemed approved.
- **Limited create.** A developer, PMC, PQS and subcontractor-class caller (including a foreman) can create a `sample_mismatch` and gets `403 FORBIDDEN` for each other `sourceKind`, through both the REST route and the port. A mutation that removes the source-kind check for the subcontractor class fails.
- **Contract-date ledger concurrency.** `concurrent_contract_date_appends_give_consecutive_seq_and_consistent_chain`: two `eot_accepted` approvals on the same contract at once produce consecutive `seq` values and a date chain where each `date_before` equals the previous `date_after`; a mutation that drops the `FOR UPDATE` on the contract row (or the `UNIQUE (contract_id, seq)`) fails it.
- **Deviations.** The port is idempotent on the source key. **Sample mismatch idempotency:** the same approved sample revision and the same location twice returns the first deviation (`created = false`); the same sample revision at flat 101 and at flat 202 creates two; the same finding again after the first is `closed` creates a new one; a call without a location is `422 DEVIATION_LOCATION_REQUIRED`; a mutation that drops `location_node_id` from the key fails the two-location test, and one that drops the status restriction fails the after-closed test. An NCR with `is_unapproved_deviation` creates one deviation, and closing the NCR (not before) allows `closed`. `critical` and `affectsAuthorityApproval` always reach the owner. A deviation with cost cannot close without a variation or a reason (`DEVIATION_COST_UNRESOLVED`). A deviation links to a frozen baseline item, and a changed baseline set does not change the link.
- **EOT.** `EOT_BASIS_REQUIRED` with no link. Linked delay events and their cause party show on the claim. `days_accepted` is set and the completion date is **not** changed in R1. The weather example of section 6.5 runs end to end with the daily-log fixtures.
- **Text guard.** The shared table of 40 English and Arabic strings, with Western and Arabic-Indic digits, runs on `title`, `description`, `conditions`, `emergency_reason` and the public comment fields, expecting `MONEY_IN_TEXT`. A clause number and a drawing number do not match.
- **Money in the WSH row by design.** A test posts every WSH write route with an `amountMinor` key and expects `400 VALIDATION_FAILED` (strict schema, unknown key).
- **Documents.** A `none` register loader that reads a CON table fails the build. A priced register requested by a non-party is `404`.

### 10.3 Mutation checks (for the independent reviewer)

Drop `contract_id` from the `WITH CHECK` of `variation_commercial`. Remove the `hasCost` write. Make the queue's `amount` unconditional. Loosen the composite foreign key. Copy `quoted_minor` in pass-up. Change `max` to `quoted`. Use `OR` in a policy. Return the CON half in `work_item_all`. Each must make at least one named test fail.

### 10.4 Observability

Metrics (names are proposals, ADR-0018 owns the key list): `variation_owner_waiting` (gauge by record type), `owner_approval_age_seconds` (histogram), `money_in_text_rejections_total{field}`, `con_scope_denied_total{resource}`, `deviation_port_replays_total`, `workflow_replanned_total`. Logs and traces carry ids and codes, never an amount, a title or a comment (ADR-0018 redaction). An alert fires when an owner step is overdue beyond its SLA by a day.

## 11. API

Base paths. `P` is `/v1/projects/{projectId}`. `C` is `P/contracts/{contractId}`. A route on `C` returns `404 NOT_FOUND` if the caller's participant is not on the contract (R4, ADR-0017). A body id that is hidden or missing is `422 REFERENCE_INVALID`. **A hidden or missing id in a query string that scopes a read** (for example `contractId` on `GET P/variations` or on the owner-approvals routes) is **`404 NOT_FOUND`** (R4), so a filter cannot be used to probe whether a contract the caller is not on exists. A `428 PRECONDITION_REQUIRED` answers a missing `If-Match` (`docs/api/conventions.md` sections 5.1 and 6.3). Writes need `Idempotency-Key` where noted (commands and creates) and `If-Match` on every versioned edit (`428` if missing). Lists are keyset pages with a `limit` of at most 100. JSON is camelCase.

### 11.1 Variations (WSH, then CON)

| Route | Permission | Notes and error codes |
| --- | --- | --- |
| `GET P/variations` | `variation:view` | Filters `status`, `cause`, `origin`, `contractId`, `hasCost`, `ownerApprovalRequired`, `from`, `to`. Sort by `createdAt` or `ref`. Never by amount |
| `POST P/variations` | `variation:create`, or `variation:instruct` for origin `engineer_instruction`, `proposal_request`, `owner_request` | Body `contractId`, `title`, `origin`, `cause`, `description`. `VARIATION_CONTRACT_KIND_NOT_SUPPORTED`, `ENGINEER_NOT_NAMED`, `MONEY_IN_TEXT`, `REFERENCE_INVALID`, `IDEMPOTENCY_*` |
| `GET P/variations/{variationId}` | `variation:view` | Returns `rowVersion`, ETag. `hasCost`. No amount |
| `PATCH P/variations/{variationId}` | `variation:edit` | Strict schema. `VARIATION_NOT_EDITABLE` when the status does not allow it, `STALE_VERSION` |
| `POST P/variations/{variationId}/serve-early-warning` | `variation:edit` | Contractor |
| `POST P/variations/{variationId}/start-instruction` | `variation:instruct` | May start the prior-approval instance |
| `POST P/variations/{variationId}/issue-instruction` | `variation:instruct` | Body `instructionId`. `OWNER_PRIOR_APPROVAL_REQUIRED`, `VARIATION_INSTRUCTION_REQUIRED`, `REFERENCE_INVALID` |
| `POST P/variations/{variationId}/request-proposal` | `variation:instruct` | |
| `POST P/variations/{variationId}/submit` | `variation:submit` | Allocates the number and starts the engine. `PROPOSAL_INCOMPLETE`, `COST_FLAG_MISMATCH`, `DELAY_LINK_REQUIRED`, `FILES_UNCLASSIFIED`, `ATTACHMENT_NOT_READY`, `MONEY_IN_TEXT` |
| `POST P/variations/{variationId}/resubmit` | `variation:submit` | `VARIATION_NOT_RETURNED` |
| `POST P/variations/{variationId}/recall`, `/withdraw` | `variation:submit`, `variation:edit` | `RECALL_NOT_ALLOWED`, `VARIATION_ALREADY_DECIDED` |
| `POST P/variations/{variationId}/delay-links`, `DELETE .../delay-links/{linkId}` | `variation:edit` | Body `delayEventId`, `relation`. `REFERENCE_INVALID` |
| `POST P/variations/{variationId}/deviation-links`, `.../baseline-links` | `variation:edit` | As above |
| `GET C/variations/{variationId}/commercial` | `variation:view` | The CON row. `404` for a non-party |
| `POST C/variations/{variationId}/commercial`, `PATCH C/variations/{variationId}/commercial` | `variation:edit` (contractor for quotation fields, consultant for assessment fields) | Field-level write rules: only the contractor writes `estimatedMinor`, `quotedMinor`, `valuationBasis`, `justification`. Only the consultant writes `assessedMinor` and `assessmentNotes`. `approvedMinor` is never client-written. `COST_FLAG_MISMATCH` |
| `GET C/variations/{variationId}/cost-entries` | `variation:view` | The insert-only ledger |
| `GET P/variation-register` | `variation:view` | The register: a plain read of `variations` (WSH) with the list filters, the same rows and columns for every caller (R-VAR-10). **No view, no join to a CON table, no subcontract variation** (a subcontract variation is listed only by `GET C/subcontract-variations`, section 11.2). No amount column and no sort by amount |
| `GET C/variation-register/amounts` | `variation:view` | The priced list for one main contract: `variations` joined to `variation_commercial` in one `security_invoker` query. Only parties of that contract. `404` for a non-party. This is a separate record from the register |
| `GET`, `POST C/approval-policy`, `PATCH C/approval-policy` | `contract:view`, `contract:edit` (employer, PMC or administrator on the contract) | `POST` creates once (`APPROVAL_POLICY_EXISTS`), `PATCH` needs `If-Match`. Every change audited. `FORBIDDEN` for the contractor side |

### 11.2 Subcontract variations (CON)

| Route | Permission | Notes |
| --- | --- | --- |
| `GET`, `POST C/subcontract-variations` | `variation:view`, `variation:create` | `C` is the subcontract. `404` for non-parties. `VARIATION_CONTRACT_KIND_NOT_SUPPORTED` if `C` is not a subcontract |
| `GET`, `PATCH C/subcontract-variations/{id}` | `variation:view`, `variation:edit` | Amounts are on the same row |
| `POST C/subcontract-variations/{id}/submit`, `/resubmit`, `/withdraw`, `/recall` | `variation:submit`, `variation:edit` | As section 5.3 |
| `POST C/subcontract-variations/{id}/create-delay-event` | `variation:edit`, `delay_event:create` | Creates the WSH delay event (days, cause, location) and the CON link. `SUBCONTRACT_DELAY_EVENT_REQUIRED` is cleared. `REFERENCE_INVALID` |
| `POST C/subcontract-variations/{id}/pass-up` | `variation:create` on the main contract | Body `mainContractId`, `title`, `confirmTitleHasNoSubcontractDetail`. Creates a new main-contract variation. `REFERENCE_INVALID`, `SUBCONTRACT_VARIATION_NOT_APPROVED` if the policy requires approval first |

### 11.3 Deviations

| Route | Permission | Notes |
| --- | --- | --- |
| `GET P/deviations` | `deviation:view` | Filters `status`, `sourceKind`, `severity`, `category`, `ownerApprovalRequired`, `hasCost`, `specSectionRef` |
| `POST P/deviations` | `deviation:create` | Body `sourceKind`, `sourceRecordId`, `severity`, `title`, `description`. `DEVIATION_DUPLICATE` (same source key), `REFERENCE_INVALID`, `MONEY_IN_TEXT` |
| `GET`, `PATCH P/deviations/{deviationId}` | `deviation:view`, `deviation:edit` | |
| `POST P/deviations/{deviationId}/baseline-links`, `DELETE .../{linkId}` | `deviation:edit` | Frozen sets only (`REFERENCE_INVALID` otherwise) |
| `POST P/deviations/{deviationId}/start-assessment` | `deviation:review` | `DEVIATION_BASELINE_REQUIRED` |
| `POST P/deviations/{deviationId}/convert-to-variation` | `deviation:review`, `variation:create` | `DEVIATION_CONVERSION_NOT_ALLOWED` |
| `POST P/deviations/{deviationId}/supersede`, `/withdraw` | `deviation:review`, `deviation:edit` | Body `reason`. `DEVIATION_ALREADY_DECIDED` |
| `POST P/deviations/{deviationId}/close` | `deviation:review` | `DEVIATION_COST_UNRESOLVED`, `DEVIATION_ACTIONS_OPEN` |
| `GET`, `POST`, `PATCH C/deviations/{deviationId}/commercial` | `deviation:view`, `deviation:edit` | The CON row. `404` for a non-party |

### 11.4 EOT claims

| Route | Permission | Notes |
| --- | --- | --- |
| `GET P/eot-claims`, `GET P/eot-claims/{eotClaimId}` | `eot_claim:view` | No amount |
| `GET P/contract-dates`, `GET C/dates`, `POST C/dates` | `GET`: project view (WSH ledger, no amounts). `POST`: `contract:edit` for the `initial` and `correction` entries | Section 6.3a. `POST` appends an entry (`Idempotency-Key`), never edits. `CONTRACT_DATE_NOT_SET` |
| `POST P/eot-claims` | `eot_claim:create` | Body `contractId`, `title`, `daysClaimed`, `delayEventIds`, `variationIds`. `EOT_BASIS_REQUIRED`, `EOT_MIXED_CAUSES`, `EOT_DAYS_INVALID`, `REFERENCE_INVALID`, `MONEY_IN_TEXT` |
| `PATCH P/eot-claims/{eotClaimId}` | `eot_claim:edit` | Includes `noticeServedOn` and `noticeClauseRef`. `STALE_VERSION` |
| `POST P/eot-claims/{eotClaimId}/submit`, `/resubmit`, `/withdraw` | `eot_claim:submit`, `eot_claim:edit` | `EOT_BASIS_REQUIRED`, `EOT_NOT_RETURNED`, `EOT_ALREADY_DECIDED` |
| `POST P/eot-claims/{eotClaimId}/delay-links`, `/variation-links` | `eot_claim:edit` | |
| `GET`, `POST`, `PATCH C/eot-claims/{eotClaimId}/commercial` | `eot_claim:view`, `eot_claim:edit` | CON |

### 11.5 Owner queue and decisions

| Route | Permission | Notes |
| --- | --- | --- |
| `GET P/owner-approvals`, `GET P/owner-approvals/summary` | `approval_step:review` plus the record's `view` | Section 7.2 |
| `POST P/workflow/steps/{stepId}/decisions` | The permission of the outcome | ADR-0014. `SIGNATURE_REQUIRED`, `STEP_UP_REQUIRED` (401), `SEGREGATION_OF_DUTIES`, `OUTCOME_NOT_ALLOWED`, `COMMENT_REQUIRED`, `STALE_VERSION`, `STEP_NOT_OPEN`, `IDEMPOTENCY_*` |

### 11.6 New problem codes

Each is added to `PROBLEM_CODES` in `packages/contracts` (Standards section 5). All are `422` with their own code (R3), apart from the engine's.

`VARIATION_CONTRACT_KIND_NOT_SUPPORTED`, `ENGINEER_NOT_NAMED`, `OWNER_PRIOR_APPROVAL_REQUIRED`, `VARIATION_INSTRUCTION_REQUIRED`, `VARIATION_NOT_EDITABLE`, `VARIATION_NOT_RETURNED`, `VARIATION_ALREADY_DECIDED`, `PROPOSAL_INCOMPLETE`, `COST_FLAG_MISMATCH`, `DELAY_LINK_REQUIRED`, `SUBCONTRACT_VARIATION_NOT_APPROVED`, `APPROVAL_POLICY_EXISTS`, `DEVIATION_DUPLICATE`, `DEVIATION_BASELINE_REQUIRED`, `DEVIATION_CONVERSION_NOT_ALLOWED`, `DEVIATION_ALREADY_DECIDED`, `DEVIATION_COST_UNRESOLVED`, `DEVIATION_ACTIONS_OPEN`, `DEVIATION_SAMPLE_MISMATCH_UNRESOLVED`, `DEVIATION_LOCATION_REQUIRED`, `SUBCONTRACT_DELAY_EVENT_REQUIRED`, `WEATHER_BASIS_REQUIRED`, `WEATHER_GROUND_NOT_CONFIGURED`, `POLICY_CANNOT_REMOVE_OWNER_STEP`, `NOTICE_PERIOD_NOT_WAIVABLE` (R2), `EOT_BASIS_REQUIRED`, `EOT_MIXED_CAUSES`, `CONTRACT_DATE_NOT_SET`, `EOT_DAYS_INVALID`, `EOT_NOT_RETURNED`, `EOT_ALREADY_DECIDED`. Reused from other designs: `MONEY_IN_TEXT`, `FILES_UNCLASSIFIED`, `PRICING_NOT_AVAILABLE`, `ATTACHMENT_NOT_READY`, `REFERENCE_INVALID`. Requested of ADR-0014: `COMMENT_REQUIRED`.

## 12. Dashboards and performance

### 12.1 What the dashboards read

| Widget | Source | Class | Release |
| --- | --- | --- | --- |
| W15a Variations (status, cause, time effect, `hasCost`, by responsible party) | `variations` through a status rollup (`rm_status_rollup`, source `variation`) | WSH | **R1** (the catalogue says R2, section 13) |
| W15b Variation amounts | Per contract, computed at read time under the viewer's participant, over `variation_commercial` | CON | R2, no variation money in R1 (the viewer must be a party) |
| W40 Specification deviations (open, by severity and source, decided by the consultant alone, decided by the owner, oldest age) | `deviations` rollup | WSH | **R1**, new |
| W41 Waiting for the owner | `OwnerApprovals.summary` and the queue | Work items (PRV and CON halves) | **R1**, new |
| W30 Delay events and EoT claims (time part) | `eot_claims`, `DelayClaimLinks` | WSH | R1. The cost part stays R2 and CON |

The rollup read model follows the dashboards design: grouped by every attribute the viewer's predicate may read, so a status rollup never leaks a count of a hidden record. A rollup of `variations` counts WSH rows only. **A subcontract variation is in no rollup**, because it is not a WSH row. The CON widget never uses a rollup.

### 12.2 Performance (targets are proposals, measured in slice V5)

- Project scale used for the benchmark: 2,000 variations, 5,000 deviations, 300 EOT claims, 40 contracts, 12 organisations.
- `GET P/variations` (50 rows, filters, keyset): p95 at most 150 ms. Index `(tenant_id, project_id, status, id)`.
- `GET P/variation-register`: p95 at most 150 ms, the same as `GET P/variations`, because it reads one WSH table. `GET C/variation-register/amounts`: p95 at most 250 ms. The join to `variation_commercial` costs one semi-join on `contract_party (tenant_id, participant_id, contract_id)`, which is indexed (Amendment 4).
- `GET P/owner-approvals` (500 open items): p95 at most 150 ms, `work_item_all` with its partial index on open items and the `LEFT JOIN` to `variation_commercial` by primary key.
- Submit (allocate number, write four rows, start the engine, outbox, audit): p95 at most 300 ms. The audit chain lock is last and held shortest (ADR-0014 D8).
- Lock order on every command: the module record row, the engine instance, steps and timers, work items, the outbox row, the audit chain last (ADR-0014 D8). A module calls the engine at most once per instance per transaction.
- No external call runs inside a transaction (Standards section 8). Document rendering, signatures' provider calls and notifications run through the outbox.

## 13. Required changes elsewhere

For the leader's spec-edit pass. This design edits none of them.

| Where | Change |
| --- | --- |
| Spec 05 section 2 and `docs/product/UPGRADES.md` release column | BP-11.3.1 (change register) and BP-11.3.2 (EOT record and decision) move to **R1** for the register, the chain and the owner approval. Valuation into IPCs (BP-11.1.2c), the notice clocks, the claim bundle, the prolongation formulas and applying an EOT stay R2 |
| Spec 05 section 4 | Replace `potential_variation`, `variation_instruction` and `variation_order` with `variation` (split into `variations` WSH and `variation_commercial` CON) plus `subcontract_variation` (CON), `variation_cost_entries`, `contract_approval_policies`, `deviation`, `deviation_commercial` and the link tables. Split `eot_claim` into `eot_claims` (WSH) and `eot_claim_commercial` (CON). Identifiers `VAR-`, `SVAR-`, `DEV-`, `EOT-` |
| Spec 05 section 5.5 and 5.6 | Replace the state diagrams with sections 5.1 and 6.2. Remove "developer approves" in favour of "owner approves when above the Engineer's authority or in a reserved category". Mark the R2 states of the EOT diagram |
| Spec 05 section 5.12 | Template keys `05.variation`, `05.variation_prior_approval`, `05.sub_variation`, `05.deviation`, `05.eot` replace the single `05.variation` and `05.eot` rows |
| Spec 05 R-45, new R-VAR-1 to R-VAR-8, R-DEV-1 to R-DEV-5, R-EOT-1 to R-EOT-8, R-SUBVAR-1 and 2 | Add. R-6 and R-45 keep their meaning, with `approved` read through `ApprovedVariations.forContract` |
| Spec 05 UAE-13 and section 5.6 text | The FIDIC 2017 detailed-claim period is 84 days in the commentary read for this design, not 42 (VP-2). Verify against the text. Replace the spec 05 `Lapsed` state and AC-18a by the non-blocking `notice_period_elapsed` indicator (section 1.4). Add `pricing_basis` (`lump_sum`, `measured`) to the contract header beside `contract_form`. Add the Civil Transactions Law articles 816(3), 828 and 829 as UAE-19, status "read in Arabic from an official copy, counsel to confirm" (VP-6) |
| Spec 05 Q-T18 | Settled for R1 by rule R-EOT-1: a claim needs a delay event or a variation |
| Spec 01 catalogue section 3.3 | `variation`: release R1, no new strings (the design uses `view`, `create`, `edit`, `submit`, `review`, `approve`, `reject`, `instruct`). `eot_claim`: release R1. **New resource `deviation`** with `view`, `create`, `edit`, `submit`, `review`, `approve`, `reject`, release R1. Ceilings: `developer` class gets `approve`, `reject`, `view`. `consultant` class gets `view`, `create`, `edit`, `review`, and `approve` and `reject` for deviations only where the party type allows it. `contractor` class gets `view`, `create`, `edit`, `submit`. `deviation:create` is also granted to `developer`, `pmc` and `cost_consultant` types **for `sample_mismatch` only**, and the `subcontractor` class (domestic and nominated subcontractors, foremen included) gets `deviation:create` **for `sample_mismatch` only**, enforced in the register (section 4.2a). **Catalogue follow-up for PR #62:** list this grant, a limited `deviation:create` on the `developer`, `pmc`, `cost_consultant` and `subcontractor` ceilings, so the ceiling data and the register agree. `subcontractor` class gets `variation:view`, `create`, `edit`, `submit` on its own subcontract only. A party class not on a contract gets nothing on its CON rows (Amendment 4) |
| Spec 01 | Move `delay_event:view` and `delay_event:create` to R1 (already requested by the dashboards and progress designs). Add the notification type keys of section 9.4 to the registry. Add R-67's list: variations, EoT claims, back-charges, **and deviations** |
| Spec 02 | State the `DeviationRegister.raise` contract of section 9.3. Rename the input fields in section 2.13.2 to `sourceRecordId` and `sourceRevisionNo`. Remove "variations later" from the correspondence row |
| Spec 05 and spec 03 | The **contract-date ledger** (section 6.3a) is owned by this design and spec 05. Spec 03 and the progress design (PR #75) read `ContractDates.get` and drop any contract date of their own. Add `contract_date_entries` and the route and event names. Adopt the canonical delay cause set (`owner`, `consultant`, `main_contractor`, `mep_contractor`, `subcontractor`, `supplier`, `authority`, `neutral`, `unknown`) with no `mixed` |
| Spec 03 | `DelayClaimLinks` is provided by this module (the progress design's Q-13 agrees). The rule `delay.open_without_claim` becomes evaluable when this module ships |
| Spec 04 and the quality design | Keep `ncr_deviation_links` and call the port. `E-31` consumers include this module |
| ADR-0014 (PR #43) | (a) `contractRole` in an assignee rule, so assignees come from the contract's party list. (b) `commentRequiredOutcomes` on a step with the code `COMMENT_REQUIRED`. (c) State that an owner step with `signatureRequired` cannot have `allowDeemed`. (d) Register the five template keys. D10's fragment uses `variation:assess`, which is not a catalogue string, so the fragment should read `variation:review` |
| ADR-0015 (PR #59) | Register the types of section 9.4, including the paired priced and unpriced types for deviations and EOT claims |
| ADR-0007 amendment (contract-scoped attachment links) | Needed before priced quotations attach (dependency D-1 of the document-control design) |
| Numbering service design | Counters for CON record types (`subcontract_variation`) must be class CON, scoped by contract, so a counter value does not reveal the count of subcontract variations to a non-party. Counters for the WSH types stay tenant scoped |
| Signatures design (PR #72) | Add the rows of section 8.2: owner approval of a deviation, owner acceptance of an EOT, and the consultant's determination |
| Dashboards design (PR #76) | W15 split into W15a and W15b and moved to R1, new W40 and W41, W30 time part R1 |
| Integration map | Add the event names of section 9.1, the ports `DeviationRegister`, `DelayClaimLinks`, `ApprovedVariations`, `OwnerApprovals`, and the identifiers `VAR-`, `SVAR-`, `DEV-`, `EOT-` (check for prefix collisions in section 3.4 of the map) |
| Glossary | Variation, specification deviation, Engineer's authority, owner prior approval, passing up |
| ADR-0005 Amendment 4 | State that `eot_claims` and `variations` WSH tables are restricted to the main contract by the composite foreign key, as an example of R9. Add `contract_approval_policies` to the list of CON tables |

## 14. Slice plan

Each slice is one pull request, with its migration, registry entries, tests and a short restore note. Migration numbers are assigned at landing time.

| Slice | Content | Depends on | Tests that must exist |
| --- | --- | --- | --- |
| V0 Foundation | Module skeleton `contracts` (`variations`, `deviations`, `eot`), problem codes, registry entries for every table, the shared `ownerRequired` pure function with its truth table, `contract_approval_policies` and its routes | ADR-0005 Amendment 4 (CON, `contract_party`), API conventions | T-ISO-10 for the policy table. The owner-rule truth table. Fail-closed default |
| V1 Variations | `variations`, `variation_commercial`, `variation_cost_entries`, link tables, numbering registration, the commands up to submit (with a fake engine), `hasCost` invariant | V0, `NumberingService` | T-ISO-1, T-ISO-2, T-ISO-4, T-ISO-5, T-ISO-6, concurrency on numbers, text-guard table |
| V2 Engine chain | Templates, the record state handler, the `onStepDecided` re-plan hook, prior approval and emergency, signatures bound, `WorkItemSource` | V1, ADR-0014 engine, signatures | Chain, re-plan, prior approval, SoD, signature and step-up tests, recall versus decision |
| V3 Deviations | `deviations`, links, `deviation_commercial`, the port, start assessment, owner rule, conversion, close rules, consumers of E-31 | V2, document-control and quality calls (null implementations replaced) | Port idempotency, NCR closing, critical and authority rules, `DEVIATION_COST_UNRESOLVED` |
| V4 EOT record | `eot_claims`, links, `eot_claim_commercial`, chain, `DelayClaimLinks`, prompts | V2, progress design delay events | `EOT_BASIS_REQUIRED`, T-ISO-8, weather end-to-end |
| V5 Owner queue and dashboards | The read, summary, `OwnerApprovals` port, rollups, W15a, W15b, W40, W41 | V2 to V4, dashboards design, ADR-0015 | T-ISO-9, T-ISO-11, performance run |
| V6 Subcontract variations | `subcontract_variations`, CON links, the two-party chain, pass-up | V2, V1 | T-ISO-3, T-ISO-7 |
| V7 Documents and notifications | Templates of section 8.3, notification types of section 9.4, search entries (WSH only, CON after the CON search policy), exports | ADR-0015, ADR-0016, ADR-0017 | Loader fitness, hostile-fixture notification tests, document isolation |

## 15. Open questions, unverified items and sources

### 15.1 Questions for the leader

| ID | Question | Proposal |
| --- | --- | --- |
| OQ-1 | Replace spec 05's three variation tables by one `variation` record? | Yes (section 3.2). One number and one history, with spec 05 stage names kept as statuses. The alternative keeps three tables and a link between them |
| OQ-2 | Is "R1 record and decision, R2 full claim workflow" (section 1.4) the right line for EOT? | Yes, because the notice clocks, the evidence chain, the schedule and the baseline need R2 inputs |
| OQ-3 | May a lower assessment by the consultant remove an owner step that the contractor's higher quotation triggered? | No (`max(quoted, assessed)`). Conservative for the owner. The alternative follows the assessed value only |
| OQ-4 | Is PMC and PQS delegation (`contract_party_authority`, defined only in PR #62) in R1? If that table is not on `main` by slice V5, it is out of R1 and the owner's own representatives are the only candidates | Include it if the table lands, because L-040 puts them in the owner's tier. Contract party changes after creation are out of R1 |
| OQ-5 | Bulk approval by the owner? | Not in R1. Each decision is signed over what was seen |
| OQ-6 | Is the default `owner_approval_always = true` right for a new contract? | Yes, fail closed. This is a **business question for the owner** too: should every variation and deviation reach the owner until the owner sets a limit |
| OQ-7 | Is an emergency instruction with owner ratification the right pattern? | Proposed. UNVERIFIED as UAE practice. Counsel and a consultant should review |
| OQ-8 | Does the consultant's determination also need a signature? | Proposed yes, with a project setting to turn it off |
| OQ-9 | If the contractor does not quote after an instruction, may the Engineer assess the value alone? | R2, with the contract's proposal period. In R1 the consultant can only record a note and the contractor must quote |
| OQ-10 | The text guard has false positives (a quantity written near a currency word). Is `422 MONEY_IN_TEXT` right on titles, or a warning with a confirmation? | Keep the shared behaviour of the blocker design for consistency |
| OQ-11 | Deviation commercial row when the cost falls under more than one contract | One row under the contract where the contractor performs. A second contract needs a second row (not in R1) |
| OQ-12 | Should the owner see a count of deviations decided by the consultant alone, and may the owner reopen one? | Counted in W40. The owner may open a new linked deviation (rule R-DEV-4) |
| OQ-13 | Subcontract EOT claims and back-to-back passing of time | R2 |
| OQ-14 | Nominated subcontractors (owner question m): if the owner rules that the client sees NSC prices, NSC variations are exposed through a projection row on the main contract, as Amendment 4 section 6 describes. Until then they are hidden like any subcontract | Hidden by default. No design change needed now |

### 15.2 UNVERIFIED and limits

- FIDIC clause numbers and periods (VP-1 to VP-3): law-firm commentary only, not the FIDIC text. The product stores clause references and periods as data.
- UAE particular-conditions practice on employer approval (VP-5), emergency ratification (OQ-7) and the idea that weather gives time but not cost (VP-4): practice knowledge, no source.
- Civil Transactions Law articles 828 and 829 (VP-6): read from the Arabic text, translation is the author's, the full chapter and any transitional rule were not checked, and the earlier Civil Code was not re-read. Counsel must confirm before any rule depends on them. The design uses them only to justify keeping a signed record of the owner's approval.
- Whether a basic platform-sealed signature suffices as the owner's "permission" and "agreed increase" under Article 829(2) is a legal question. It is the signatures design's open question 1.
- Benchmarks in section 12.2 are targets, not measurements.

### 15.3 Sources

- Civil Transactions Law, Federal Decree-Law No. 25 of 2025, Arabic text as published by Dubai Municipality: <https://dm.gov.ae/documents/federal-decree-law-no-25-of-2025-on-the-issuance-of-civil-transactions-law/>. Articles 828 and 829 are on pages 120 and 121 of the PDF. The official metadata page is <https://uaelegislation.gov.ae/en/legislations/4011> (reported by `docs/product/research/regulatory-verifications.md`).
- `docs/product/research/uae-owner-oversight-variations-delays.md` (on `main`): sections 3.1 to 3.3, 4.2, 5, 9 and 10. [Clyde and Co, FIDIC Red Book 2017, a MENA perspective](https://www.clydeco.com/clyde/media/blogslibrary/brexit/Clyde__Co_-_FIDIC_Red_Book_2017_-_A_MENA_Perspective_FINAL.pdf) for the 84-day detailed claim.
- FIDIC claims commentary (not primary): [CMS](https://cms.law/en/gbr/legal-updates/new-fidic-second-editions-revamped-claims-and-dispute-resolution-provisions), [Fenwick Elliott](https://www.fenwickelliott.com/knowledge-hub/international-quarterlies/issue-25/changes-to-the-claims-provisions-in-the-2017-fidic-red-book/), [ICC guest note](https://iccwbo.org/news-publications/guests-blog-speeches/guest-blog-its-easy-when-you-know-how-an-explanation-of-the-ins-and-outs-of-claims-under-fidic-2017/).
- In the repository: spec 05 sections 4, 5.5, 5.6, 5.12 and 6.4; spec 01 sections 3.3, 3.7 and R-59 to R-70; `docs/product/research/uae-project-lifecycle.md` section 2.4; ADR-0005 Amendment 4 (PR #62); ADR-0014 D2, D7 to D10 (PR #43); ADR-0015 (PR #59); ADR-0017 (PR #60); `docs/api/conventions.md` (PR #71); the designs in PRs #69, #74, #75, #76, #79 and #72.
