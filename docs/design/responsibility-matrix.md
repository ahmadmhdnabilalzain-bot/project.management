# Design: responsibility matrix and blocker routing (platform, R1)

- **Status:** Draft, written by a worker session for the leader (branch `claude/p1-gap-matrix-emergency`). Implementers follow it slice by slice (section 11).
- **Upgrade:** U-39. It is the small design that `docs/design/blocker-register.md` Q-B3 deferred, and it closes the `NO_SPEC`, `NO_AC` and `CONFLICT` gaps of the U-39 row in `docs/product/r1-coverage.md`. The `NO_DEMO` gap stays open until the seed worker adds the records of section 12.
- **Home:** spec 01 (platform core), next to the blocker register. It is a small platform module `responsibility` in `apps/api/src/modules/platform/responsibility/`, below `site`, `documents` and `quality` in the build order.
- **Ledger:** L-041 (cross-party blockers, assigned to the responsible party), L-039 (site status follows the project, money follows the contract), L-046 (the organisation chart), L-052 (the demo must be perfect).
- **Builds on:** the blocker register (`docs/design/blocker-register.md`), the organisation chart (`docs/design/staff-and-company-documents.md` §2.8 and §7), `docs/design/RULINGS.md` (R1 to R10), and the gap analysis lines for U-39 (`docs/product/gap-analysis-L041.md` §5.5).
- **Not covered:** the blocker lifecycle itself (the register owns it), the review chains of document control (section 1.2 says what they must adopt), cost claims (spec 05, CON), and UI layouts.

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this document has a subcontractor or supplier, or one of their roles or personas, sign in, act, read or be notified, the main contractor does it instead and names that organisation on the record. Nothing is sent to it. This paragraph prevails over the text below.

## 1. Scope

The owner's sign-off row says blockers "reach someone by name without hand-routing". The register as written lets the raiser pick the blocking organisation by hand (`blocker-register.md` §1.2). This design closes that gap with one rule: **routing is by matrix, with a manual override.**

### 1.1 In scope for R1

| Item | Notes |
| --- | --- |
| A per-project table that maps a trade or a work package, an optional zone, and a responsibility kind to a responsible organisation and, optionally, a named position from the organisation chart | Section 2 |
| Three kinds: `blocker_holder`, `escalation_contact`, `default_reviewer` | Section 2.3 |
| A resolver that the existing `Blockers.raise` path calls to suggest, and where it is unambiguous to pre-fill, the holding organisation | Section 4 |
| Edits by the main contractor and the lead consultant only, each one audited. An edit never reassigns an open blocker | Sections 5 and 6 |
| A read route that every project participant can use, within the participant visibility rules | Section 7 |

### 1.2 Deferred and owned elsewhere

| Item | Why and when |
| --- | --- |
| Reviewer routing for submittals and RFIs | The `default_reviewer` rows are stored and served by the resolver in R1. Design 02 adopts them in its own slice. Request MR-3 (section 11.3). Nothing in R1 depends on it |
| Escalation chain of the blocker engine template | The register's chain is "the blocking organisation's lead, then the main contractor PM, then the consultant and the developer" (`blocker-register.md` §7). R1 keeps that chain. An `escalation_contact` row, when one exists, is used as the first named person of the first step. It never changes the order |
| Routing for inspections, hold points and snags | These sources already name an organisation. They pass `blockingOrgId` and skip the matrix |
| Automatic reassignment of open work when a row changes | Out. Rule R-RM-5 |
| Subcontractor self-service edits | Out. Only the main contractor and the lead consultant edit (section 5) |

### 1.3 Money

The matrix holds no money, no contract id and no price-bearing text (R7). Every table is class WSH. The money guard (`MoneyGuard.check`, `docs/api/conventions.md` §7.8) runs on its one free-text field, `note`.

## 2. Data model

### 2.1 Conventions

Plain plural `snake_case` tables, the common envelope of spec 01 §4.1 (`id`, `tenant_id`, `project_id`, `owner_org_id`, `created_at`, `created_by`, `updated_at`, `updated_by`, `row_version`, `deleted_at`), `text` with `CHECK` for enums. Every unique index and foreign key starts with `tenant_id` and `project_id`. `ENABLE` and `FORCE ROW LEVEL SECURITY` with the canonical tenant predicate. Migration `NNNN_platform_responsibility_matrix.sql`, forward-only, numbered in merge order (RULINGS §7). JSON uses camelCase.

### 2.2 `responsibility_rows` (class WSH)

One row says: for this scope and this kind, this organisation answers, and this seat on the chart is the named person.

| Column | Type | Notes |
| --- | --- | --- |
| `kind` | text | CHECK in `blocker_holder`, `escalation_contact`, `default_reviewer` |
| `trade_id` | uuid NULL | The site trade (spec 01 §4.2 reference list). A reference to the list, never free text |
| `wbs_node_id` | uuid NULL | A work package (WBS node of type `work_package`). Beats a trade (section 4.2) |
| | | CHECK that exactly one of `trade_id` and `wbs_node_id` is set |
| `lbs_node_id` | uuid NULL | A zone or level (an `lbs` node). NULL means the whole project. A node covers its whole subtree, matched with `starts_with` on the node path, never `LIKE` (RULINGS §2) |
| `responsible_participant_id` | uuid | The responsible organisation. Composite foreign key to `participant` |
| `position_id` | uuid NULL | A seat on the organisation chart (`project_position`). When set, the composite foreign key `(tenant_id, project_id, responsible_participant_id, position_id)` forces the seat to belong to the same organisation |
| `note` | text NULL | S0, at most 280 characters, money guard applies |
| `status` | text | `active` or `retired`. A retired row is kept for the audit trail and ignored by the resolver. Rows are never deleted |

Indexes:

```sql
CREATE UNIQUE INDEX responsibility_rows_scope_uq
  ON responsibility_rows (tenant_id, project_id, kind,
                          coalesce(trade_id, wbs_node_id), (trade_id IS NULL),
                          coalesce(lbs_node_id, '00000000-0000-0000-0000-000000000000'))
  WHERE status = 'active' AND deleted_at IS NULL;
```

The index means one active row per kind and scope. A second organisation for the same scope is refused at write time (`422 RESPONSIBILITY_SCOPE_TAKEN`), so ambiguity can only come from different scopes that overlap (section 4.2). Also `(tenant_id, project_id, responsible_participant_id, status)` for the "what am I responsible for" read.

A trigger blocks `DELETE` for all roles. A `position_id` is a pointer to the chart and gives nobody a permission. The chart is a directory, not a role assignment (`staff-and-company-documents.md` §7.2), and this design keeps that rule.

### 2.3 The three kinds

| Kind | Meaning | Read by |
| --- | --- | --- |
| `blocker_holder` | The organisation that normally holds up work in this scope when something is not ready (a ceiling not closed, a void not inspected) | The blocker register at raise (section 4) |
| `escalation_contact` | The named person to try first when a blocker in this scope goes late | The blocker engine template, as the first named candidate of its first escalation step |
| `default_reviewer` | The organisation and seat that reviews work of this trade or package by default | Design 02, later (MR-3) |

### 2.4 Table registry

| Table | Class | Notes |
| --- | --- | --- |
| `responsibility_rows` | WSH | Section 2.2. No money column, no CON id. The ADR-0005 Amendment 4 fitness test applies |

There is no history table. The audit log carries each change (section 8). A fitness test asserts that the table has no column named like an amount and no `contract_id`.

## 3. Rules

| Id | Rule |
| --- | --- |
| R-RM-1 | Routing is by matrix with a manual override. The matrix suggests. It never forces. A raiser who names `blockingOrgId` in the request is always obeyed, subject to the register's own guards (a participant, a proxy for a record-only party, and `blocked <> blocking`) |
| R-RM-2 | The matrix pre-fills only when the answer is unambiguous: exactly one distinct organisation at the best rank (section 4.2). Otherwise it returns the candidates and pre-fills nothing |
| R-RM-3 | With no `blockingOrgId` in the request and no matching row, the create request fails with `422 BLOCKER_HOLDER_UNRESOLVED`. The error names the missing row: the trade or work package, and the zone, that no row covers (gap analysis U-39 line 1) |
| R-RM-4 | The matrix is a lookup used inside the one `Blockers.raise` path. There is no second routing path, no routing job and no routing event (R8) |
| R-RM-5 | Editing a row does not reassign any open blocker, and does not change any open work item. Only new raises read the new row (gap analysis U-39 line 2). A holder of `blocker:assign` can still reassign an open blocker by hand |
| R-RM-6 | A row for an organisation that leaves the project (E-07) is retired by the system with reason `participant_left`, and the main contractor gets a work item to replace it. Rows are never silently dropped |
| R-RM-7 | A record-only party (an authority, a lab, a master developer) can be a `blocker_holder`. The raise then needs a proxy, as the register already says, and the resolver returns the proxy suggestion with it (section 4.3) |
| R-RM-8 | The matrix gives no permission and no visibility. A person named in a row sees nothing more because of it (A2, A4 and the blocker visibility contract still decide) |

## 4. Routing through the `Blockers` port

### 4.1 One path

`Blockers.raise` (`blocker-register.md` §5) keeps its signature, with two changes that are backward compatible:

1. `blockingOrgId` becomes optional when the caller supplies a trade or a work package. A new optional field `tradeId` is added. When absent, the port derives the trade from `wbsNodeId` if the WBS node carries one. If neither exists and `blockingOrgId` is absent, the answer is `422 BLOCKER_HOLDER_UNRESOLVED`.
2. When `blockingOrgId` is absent the port calls `ResponsibilityMatrix.resolve` in the same transaction. If the answer is unambiguous, that organisation becomes `blocking_org_id`, and the response carries `routing: { source: "matrix", rowId }`. If the caller gave `blockingOrgId`, `routing.source` is `manual`, and a differing matrix answer is recorded as `routing.matrixSuggested` for the audit entry only.

Every other source (daily log, meeting, inspection, document hold, dashboard) goes through the same `raise`, so all of them get the same rule. The convergent raise key, the visibility rules and the no-price rule are unchanged.

### 4.2 The resolver

`ResponsibilityMatrix.resolve(tx, { kind, tradeId?, wbsNodeId?, lbsNodeId? })` returns `{ outcome, rows[] }`.

1. Collect active rows of the kind whose scope matches. A work-package row matches when the blocker's WBS node is that package or sits under it. A trade row matches when `tradeId` equals the row's trade. A zone matches when the blocker's location is the zone or sits under it. A row with no zone matches every location.
2. Rank each match. The scope kind comes first: a work-package row beats a trade row. Within the work-package scope kind, a row on a deeper WBS node (a child package) beats a row on its parent, the same way zones are ranked. Within the same scope kind a row with a zone beats a row with none, and a deeper zone beats a shallower one. The order of comparison is: scope kind, then WBS depth, then zone depth.
3. Take the best rank. If every row at that rank names the same organisation, the outcome is `resolved`. If they name more than one organisation, the outcome is `ambiguous` and the candidates are returned. If there is no match, the outcome is `none`.

Because the unique index allows one active row per kind and scope, two rows can tie only when they are different scopes of equal rank that both match (for example a trade row and a second trade row that the blocker touches through two trades, or two packages at the same depth). A parent package and its child never tie, because depth ranks them. The tie is shown, never guessed.

### 4.3 What the raiser sees

| Outcome | Raise with no `blockingOrgId` | The suggest route |
| --- | --- | --- |
| `resolved` | The blocker is created with that organisation. The raiser sees "routed by the matrix to Meadowlark Ceilings" and can reassign it with the register's own `:reassign` rule, or cancel | `outcome: resolved`, the row, the organisation and the named seat |
| `ambiguous` | `422 BLOCKER_HOLDER_AMBIGUOUS` with `params.candidates` (organisation ids the caller may see, at most 5). The screen shows them as a pick list | `outcome: ambiguous`, the candidates |
| `none` | `422 BLOCKER_HOLDER_UNRESOLVED` naming the missing trade or package and zone | `outcome: none`, the missing key |

When the resolved organisation is record-only, `422 BLOCKER_PROXY_REQUIRED` applies as today, and the suggest route returns the main contractor as the proposed proxy. A raise that names the proxy completes.

The suggest route is a read of the same resolver. It exists so the screen can pre-fill while the user types. It writes nothing and creates no blocker, so it is not a second routing path.

## 5. Who may edit

| Caller | May |
| --- | --- |
| The main contractor (party type `main_contractor`) | Create, change and retire rows of every kind |
| The lead consultant (party type `lead_consultant`) | The same |
| Every other participant | Read only (section 7). A write returns `403 FORBIDDEN` |

The permission is `responsibility:edit` with the ABAC rule written out, as for `blocker:edit` in the register: the caller's participant has party type `main_contractor` or `lead_consultant`, and the caller holds the string. Default holders of the string: Project manager (Contractor) and Planner (Contractor), and the lead consultant's Principal and Resident engineer. `responsibility:view` goes to every login party type. Section 11.2 lists the catalogue request. The responsible organisation of a row must be a participant of the project. A main contractor can name a subcontractor, a consultant can name a design sub-consultant. Neither can name an organisation that is not on the project.

If both the main contractor and the lead consultant hold a row for the same scope, the unique index makes the second write a `422 RESPONSIBILITY_SCOPE_TAKEN`, and the response names the existing row. They resolve it by editing it. The audit entry shows who changed it last.

## 6. Lifecycle

Rows have two states, `active` and `retired`. There is no engine template, because a row is a directory entry and not an approval. A change is an ordinary `PATCH` with `If-Match` (R2). Retiring sets `status = 'retired'`, with a reason in the audit entry. A retired row can be re-activated by a new `POST` for the same scope.

## 7. API

Base path `/v1/projects/{projectId}` (R5). JSON is camelCase. Errors are `application/problem+json` with `code` and `requestId`. Every `POST` takes `Idempotency-Key` (R6). Every `PATCH` needs `If-Match` and answers with `ETag` and `rowVersion`, and a stale one is `409 STALE_VERSION` (R2). A missing or hidden path id is `404 NOT_FOUND`. A body id that is missing or hidden is `422 REFERENCE_INVALID` (R4).

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET /responsibility-rows` | `responsibility:view` | Filters `kind`, `tradeId`, `wbsNodeId`, `lbsNodeId`, `participantId`, `status`. Keyset-paged, `limit` at most 100. Rows whose organisation the caller may not see (participant visibility, spec 01 §3.7) are omitted, and the count follows |
| `POST /responsibility-rows` | `responsibility:edit` | Body: `kind`, `tradeId` or `wbsNodeId`, `lbsNodeId?`, `participantId`, `positionId?`, `note?`. `422 RESPONSIBILITY_SCOPE_TAKEN`, `422 RESPONSIBILITY_POSITION_MISMATCH`, `422 MONEY_IN_TEXT` |
| `PATCH /responsibility-rows/{rowId}` | `responsibility:edit` | `If-Match`. Fields `participantId`, `positionId`, `note`. The scope fields never change: retire the row and add a new one |
| `POST /responsibility-rows/{rowId}:retire` | `responsibility:edit` | Body `reason`. `422 RESPONSIBILITY_ROW_RETIRED` on a repeat |
| `GET /responsibility-rows:resolve` | `responsibility:view` | Query `kind`, `tradeId?`, `wbsNodeId?`, `lbsNodeId?`. The suggest route of section 4.3. A query id that is hidden is `404` |

`POST /blockers` is the register's route and keeps its path (section 4.1). Proposed problem codes: `RESPONSIBILITY_SCOPE_TAKEN`, `RESPONSIBILITY_POSITION_MISMATCH`, `RESPONSIBILITY_ROW_RETIRED`, `BLOCKER_HOLDER_UNRESOLVED`, `BLOCKER_HOLDER_AMBIGUOUS`. They go into the code catalogue in `packages/contracts`.

## 8. Events, audit, search, observability

**Events** are thin (ADR-0013 D6): `responsibility_row.changed.v1` with ids, `kind`, `status` and organisation id. It has one consumer in R1, the web cache. It carries no text.

**Audit** (ids, versions and hashes only): `responsibility.row_created`, `responsibility.row_changed`, `responsibility.row_retired`. Each entry holds the row id, the before and after organisation ids and seat ids, and the actor. A changed note is recorded as a hash. The blocker's own audit entry `blocker.raised` gains `routingSource` (`matrix` or `manual`) and, for a manual raise that differed, `matrixSuggestedOrgId`.

**Search.** Rows are not indexed. The matrix is a small table read by filter.

**Observability.** Logs carry `requestId`, `tenantId`, `projectId` and row ids, never the note. Metrics: `responsibility_rows_active{kind}`, `blockers_routed_total{source}` (`matrix`, `manual`) and `blocker_holder_unresolved_total`. A rising unresolved count is the signal that the matrix has holes. Troubleshooting: when a raise is refused with `BLOCKER_HOLDER_UNRESOLVED`, the problem body names the missing key, so support finds the missing row without reading the database.

## 9. Security and threats

| Threat | Control |
| --- | --- |
| A subcontractor edits the matrix to dodge a blocker | Edit is limited to the main contractor and the lead consultant (section 5). Test AC-RM-6 |
| A subcontractor learns which other subcontractor holds what | Reads follow participant visibility. A row whose organisation the caller cannot see is omitted from lists and counts, and `GET` of a hidden row is `404`. AC-RM-7 |
| The matrix is used to grant access | R-RM-8. A fitness test asserts that no policy reads `responsibility_rows` |
| A price is written into a note | Structural rule (no money column) and the money guard on `note`. AC-RM-9 |
| A row points to a seat of a different organisation | Composite foreign key and `RESPONSIBILITY_POSITION_MISMATCH` |
| An edit silently moves open work | R-RM-5 and AC-RM-5 |
| An existence oracle through a convergent raise | Unchanged from the register (§2.6). The resolver adds no new answer for a hidden blocker |

## 10. Acceptance criteria

The first two are the proposed lines for U-39 in `docs/product/gap-analysis-L041.md` §5.5, adopted word for word in meaning and refined only where the manual override needs it.

| Id | Criterion |
| --- | --- |
| AC-RM-1 | (U-39 line 1) A blocker raised with a trade or a work package and a location, and with no `blockingOrgId`, takes its blocking organisation from the matrix. With no matching row the create request fails with `422 BLOCKER_HOLDER_UNRESOLVED`, and the error names the missing row |
| AC-RM-2 | (U-39 line 2) Editing or retiring a matrix row does not reassign an open blocker or change an open work item, and writes an audit entry with the before and after organisation |
| AC-RM-3 | A raiser who names `blockingOrgId` is obeyed even when the matrix says otherwise. The blocker records `routingSource = manual`, and the audit entry holds the matrix suggestion |
| AC-RM-4 | When two organisations tie at the best rank, the raise with no `blockingOrgId` returns `422 BLOCKER_HOLDER_AMBIGUOUS` with the candidates, and creates nothing |
| AC-RM-5 | The most specific row wins: a work-package row over a trade row, a child work package over its parent package, a zone row over a whole-project row, a deeper zone over a shallower one. A test table covers each pair, and a parent and child package that name different organisations resolve to the child's organisation, never `ambiguous` |
| AC-RM-6 | A user of a subcontractor, the developer or a design sub-consultant gets `403 FORBIDDEN` on every write route. A main contractor user and a lead consultant user succeed |
| AC-RM-7 | A subcontractor's list of rows omits rows naming an organisation that participant visibility hides from it, and a `GET` of such a row is `404 NOT_FOUND`, with no difference in body, status or headers from an id that does not exist |
| AC-RM-8 | A second active row for the same kind and scope is refused with `422 RESPONSIBILITY_SCOPE_TAKEN` under 20 parallel requests, leaving one row |
| AC-RM-9 | The `note` refuses an amount with `MONEY_IN_TEXT` and changes no row. The table has no money column and no contract id (fitness test) |
| AC-RM-10 | A record-only holder (an authority) routes to the proxy suggestion, and the raise completes only with a proxy |
| AC-RM-11 | A participant that leaves the project has its rows retired, and the main contractor gets one work item. No open blocker changes |
| AC-RM-12 | The suggest route and the raise return the same organisation for the same input, and the suggest route writes no row (a test counts rows and audit entries) |

## 11. Slice plan, requests and questions

### 11.1 Slices

Each slice is one PR under 400 changed lines of non-generated code, with the migration and tests listed.

| Slice | Scope | Tests |
| --- | --- | --- |
| RM1 Table and edits | `responsibility_rows`, the CRUD routes, the edit permission, audit | RLS fitness (class WSH, FORCE, composite keys, no money column, no policy reads it), AC-RM-6 to AC-RM-9, AC-RM-8 under parallel load |
| RM2 Resolver and routing | `ResponsibilityMatrix.resolve`, the `Blockers.raise` change, the suggest route, the new problem codes | AC-RM-1 to AC-RM-5, AC-RM-10, AC-RM-12 |
| RM3 Leave handling and web | The E-07 consumer, the work item, the matrix screen and the raise form pre-fill, English and Arabic | AC-RM-11, axe and keyboard checks, RTL |

Mutation checks for the reviewer: let the resolver pre-fill on a tie, let a manual `blockingOrgId` be overridden by the matrix, let an edit rewrite open blockers, remove the scope unique index, let a subcontractor write. Each must fail a test.

### 11.2 Catalogue requests (spec 01 §3.3)

> **Landed in P-CAT.** Every request below was decided in the permission catalogue PR (branch `claude/p3-permission-catalogue`, spec 01 sections 3.3 to 3.4): accepted, accepted with a corrected name, rejected, or left as an open question. The decision table is in that PR's description. Build against the catalogue, not against this list.

| Id | Request |
| --- | --- |
| MR-1 | Add the resource `responsibility` with the standard actions `view` and `edit`. Owner spec 01, release R1, project scoped. `edit` carries the written-out rule of section 5. `view` goes to every login party type. `edit` goes to Project manager and Planner (Contractor) and to the lead consultant's Principal and Resident engineer |
| MR-2 | Add the optional `tradeId` input to `Blockers.raise` and the fields `routing` and `routingSource` to the blocker read model. Update `blocker-register.md` §5 in the same PR as slice RM2 |
| MR-3 | Design 02 reads `default_reviewer` rows for reviewer defaults (spec 02 §5.3). The request is for its next pass. R1 does not depend on it |

### 11.3 Dependencies

| Id | Dependency |
| --- | --- |
| MD-1 | The Blockers port and register (`blocker-register.md`) |
| MD-2 | The organisation chart tables `project_position` (`staff-and-company-documents.md` §2.8) |
| MD-3 | The `trade` reference list and the `lbs` and `wbs` nodes of spec 01 §4.2 |
| MD-4 | `ParticipantDirectory` for participant visibility and the record-only flag |

### 11.4 Open questions

| Id | For | Question | Recommendation |
| --- | --- | --- | --- |
| Q-RM1 | Leader | Does the WBS node carry a `trade_id` so the port can derive the trade? | Unverified: no spec read says so. Until it does, the raiser or the source module passes `tradeId`, and a work-package row needs no trade |
| Q-RM2 | Leader | May the developer or PMC edit the matrix? | No. The sign-off names the main contractor and the lead consultant. Revisit after the pilot |

## 12. Seed records for the seed worker

The seed worker adds these to `docs/design/demo-seed/` and the checker. This design does not edit the seed. The names below use the existing company, work-package and position ids. A new file is needed, and its name must not clash with slot 06 (the coverage matrix already notes the 06 clash). Propose `12-provisional-responsibility.yaml`, with the top-level key `provisional_responsibility`, as the seed README requires for provisional files.

| Row id | Kind | Scope | Organisation | Seat |
| --- | --- | --- | --- | --- |
| `rr-001` | `blocker_holder` | work package `wp-ceilings`, whole project | `dom-meadowlark-ceilings` | `pos-meadowlark-ceilings-pm` |
| `rr-002` | `blocker_holder` | work package `wp-mep-first-fix`, whole project | `mep-palmcool` | `pos-mep-pm` |
| `rr-003` | `blocker_holder` | work package `wp-security-elv`, whole project | `nsc-sentinel-vision` | `pos-sentinel-vision-pm` |
| `rr-004` | `blocker_holder` | work package `wp-facade`, whole project | `dom-glasswing-facade` | `pos-glasswing-facade-pm` |
| `rr-005` | `blocker_holder` | work package `wp-blockwork`, whole project | `gc-ironbark` | `pos-gc-cm` |
| `rr-006` | `escalation_contact` | work package `wp-ceilings`, whole project | `gc-ironbark` | `pos-gc-pm` |
| `rr-007` | `escalation_contact` | work package `wp-security-elv`, whole project | `gc-ironbark` | `pos-gc-pm` |
| `rr-008` | `default_reviewer` | work package `wp-ceilings`, whole project | `sup-keystone` (the supervision consultant) | `pos-sup-resident` |
| `rr-009` | `blocker_holder` | a work-package row that overrides a whole-project row: `wp-mep-first-fix` on the zone `L7 to L9`, to show that the zone row wins | `dom-quillon-hvac` | `pos-quillon-hvac-pm` |
| `rr-010` | `blocker_holder` | a retired row, to show the audit trail: `wp-ceilings` before the current holder | `dom-meadowlark-ceilings` | none, status `retired` |
| `rr-011` | `blocker_holder` | a child package over its parent, to show that the deeper package wins: a parent row on `wp-mep-first-fix` (`rr-002`) and a child row on a package under it. The seed has no WBS children yet, so the seed worker adds one child node or drops this row | `dom-bluewren-plumbing` | `pos-bluewren-plumbing-pm` |

Check before adding: the company ids above were read from `02-parties.yaml` (`sup-keystone` is the supervision consultant) and every seat id from `06-provisional-organisation.yaml`. The seed has no location tree yet (`01-project.yaml` holds work packages and milestones only), so `rr-009` needs a zone node for levels 7 to 9. The seed worker adds that node, or drops `rr-009` and the zone-wins test data with it. The checker rules to add: every row's organisation is a party in `02-parties.yaml`, every seat id exists in `06-provisional-organisation.yaml` and belongs to that organisation, every work package exists in `01-project.yaml`, there is at most one active row per kind and scope, and each seeded blocker whose blocking company has a `blocker_holder` row for its blocked work package resolves to that company (this ties blk-001 to `rr-001`).

Demo story: Tomas Haddad (`u-tomas`, site engineer, for the CCTV subcontractor) raises a blocker on the ceiling package and picks no organisation. The form pre-fills Meadowlark Ceilings from `rr-001` and shows the named seat. Tomas submits, and Faris Delacroix (`u-faris`), who holds the ceiling package for the main contractor, sees "I am holding someone". Faris then opens the matrix and edits a row, and sees that the open blocker has not moved. The sign-off sentence "blockers reach someone by name without hand-routing" is then shown, not told.

## 13. Changes elsewhere

| Where | Change |
| --- | --- |
| `docs/design/blocker-register.md` §1.2, Q-B3 | Done in this PR: routing is by matrix with a manual override |
| `docs/design/blocker-register.md` §5 | The `raise` input gains `tradeId?` and an optional `blockingOrgId`. Done in slice RM2, request MR-2 |
| Spec 01 §3.3 and §4.2 | Add the `responsibility` resource and the `responsibility_row` entity (MR-1). Leader's pass |
| `docs/product/gap-analysis-L041.md` U-38 line 2 | "Escalates to the next contact in the responsibility matrix" is met by the `escalation_contact` rows (section 2.3). No edit needed |

## 14. As built in M05-3a

What M05-3a builds differently from the text above, and why. Where this section and the text differ, this section holds until the slice that closes the gap.

| Point | As built | Why |
| --- | --- | --- |
| `position_id` (§2.2) | Not built. A row names a company, not a seat | The organisation chart (`project_position`) is not on `main`. The column and its foreign key come with the chart slice |
| Who reads (§7) | Client side, consultant side and the main contractor read every row. Any other company reads the rows that name it | The same reach as the blocker register, so a list never shows a company that the register would hide |
| Who writes (§5) | `responsibility:edit`, held by a `main_contractor` or a `lead_consultant` that is active on the project | As designed. A record-only company has no login: its rows are written by those two |
| Notices | A row changes who a later raise is routed to, and so who is told. It tells nobody by itself and moves no open blocker | R-RM-5 |
| `escalation_contact`, `default_reviewer` | Stored and served by the resolver, read by nothing yet | They name a seat, which needs the chart |
| Leaving a project (R-RM-6) | Rows of a suspended or removed company stop resolving; they are not retired | Retiring them is slice RM3, with the work item and the screens |
| Paths (§6) | `.../responsibility-rows/resolve` and `.../{rowId}/retire` | The router reads a colon as a parameter; `/retire` matches the blocker steps |
| Retire reason | Kept in `retired_reason` (≤280, money guard) | The audit chain keeps hashes only, so the reason would be unreadable |
| Trade of an activity (Q-RM1) | The raise names `tradeId`; nothing is derived from the activity | `wbs_nodes` has no trade column |
| Ambiguous answer | The `422` names no company | The candidates can include companies the raiser does not deal with |
| Event and metrics (§8) | No `responsibility_row.changed.v1` and no metrics | Nothing consumes the event yet; audit and the log line record each change |
| Demo seed | Rows rr-001 to rr-008 and rr-010, without seats. The caller supplies the work package ids | No demo seed builds the work breakdown yet |

### 14.1 Order of precision

Highest first. A row is read only while it is active, its package and zone exist, and its company is active on the project.

1. A work package row beats a trade row.
2. Between package rows, the deeper package wins.
3. Between rows still level, the deeper zone wins; "the whole project" is the shallowest.

The database keeps one live row for a kind, a trade or package, and a zone. A raise names one trade and one chain of packages and zones, so two stored rows never rank level. `BLOCKER_HOLDER_AMBIGUOUS` is therefore kept as a guard only, and nothing the API writes can produce it.

