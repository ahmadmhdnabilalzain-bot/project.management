# Live site progress report: technical design (R1)

- **Owner:** worker session (Sonnet), for the leading session
- **Status:** Draft for leader review
- **Implements:** spec 03 (`docs/product/modules/03-planning-progress-and-meetings.md`) §4.3, §5.4, §6 (R-9 to R-16, R-29, R-30), §7.5 to §7.7, §12.2 (AC-11 to AC-20); ledger L-025, L-039, L-041, L-042, L-043, L-044, L-045, L-048; upgrades U-16, U-41, U-52, U-53
- **Depends on (on `main`):** ADR-0013 event outbox and `docs/product/research/uae-project-lifecycle.md`.
- **Depends on (not yet on `main`):** ADR-0014 approval engine (PR #43), ADR-0015 notifications (PR #59), ADR-0017 document generation (PR #60), ADR-0005 amendments (PRs #42 and #62), and the project-structure slice (`wbs_nodes`, `location_nodes`). Where this design leans on a draft, the sentence says so.
- **Verification status key:** a claim marked **UNVERIFIED** has no measurement or official source behind it yet. Every performance figure in §12 is an estimate until the benchmark in slice S3 or S5 produces `EXPLAIN (ANALYZE)` evidence.

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this document has a subcontractor or supplier, or one of their roles or personas, sign in, act, read or be notified, the main contractor does it instead and names that organisation on the record. Nothing is sent to it. This paragraph prevails over the text below.

## 0. Summary

The live progress report is a computed view over four kinds of data: the project's work structure (WBS), weights that say how much each part of the work counts, claimed and certified progress per work item, and a baseline programme that says what should have happened by now. A **frozen snapshot** of that view is what the consultant certifies and what leaves the system as a PDF, an Excel file or an evidence pack.

Decisions that shape everything below:

| ID   | Decision                                                                                                                                                                                                                                                                                                             | Why                                                                                                                           |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| DD-1 | All progress arithmetic is integer arithmetic. Progress is held in **ppm** (millionths of the whole, 1,000,000 = 100%), weights in **basis points** (bp, 10,000 = 100% of the siblings) and effective weights in **nano-fractions** (1,000,000,000 = the whole project). Rounding happens once, at the end, half-up. | Standards forbid floats for money and the same discipline makes progress reproducible and testable to the last digit.         |
| DD-2 | A project has **versioned, immutable weight sets**. Sibling weights must sum to exactly 10,000 bp when a set is activated.                                                                                                                                                                                           | A snapshot can name the weight set it used, so a 2026 report can be explained in 2028.                                        |
| DD-3 | Progress weights and the S-curve come from **programme (WSH) data only**: declared weights, planned effort, baseline dates. They are never read from, or reconciled to, any contract value (L-042 to L-044, W03).                                                                                                    | The consultant and the client must not be able to infer subcontract prices from the curve (L-039).                            |
| DD-4 | The overall value is a **flattened, single-rounding** roll-up: `Σ (leaf effective weight × leaf progress)`. It is linear, so incremental updates are exact and cannot drift.                                                                                                                                         | Level-by-level rounding drifts and cannot be maintained incrementally. See the deviation list in §14.1.                       |
| DD-5 | R1 baseline import is **CSV only**. XER, P6 XML and MS Project XML are R2.                                                                                                                                                                                                                                           | Smallest safe parser surface that satisfies U-52 and the owner's "baseline loaded at project start" (L-041).                  |
| DD-6 | A snapshot has two sealed layers: the **claim layer** (hash at freeze) and the **review layer** (consultant decisions, hash at certification).                                                                                                                                                                       | Verification happens after the freeze, so one hash at freeze cannot also cover the certified figures.                         |
| DD-7 | Live overview is computed on read from a per-leaf current-value table. Only the S-curve series has an incrementally maintained read model.                                                                                                                                                                           | This is the cheapest design that meets the budgets in §12. The ancestor read model is held back until a benchmark demands it. |
| DD-8 | Delay alerts are produced by a daily evaluator plus event triggers, delivered through ADR-0015, and are free of money by construction.                                                                                                                                                                               | L-039: subcontractor delays reach the consultant and the client, subcontract money never does.                                |
| DD-9 | The series is **weekly** and runs from project start to the handover week. A weekly baseline (the approved programme) is supported next to the leaf-level baseline. Every delay carries a **cause party**, and delay alerts name it. EOT and variation links are read through a port and never stored here (L-045).  | The owner's first dashboard item is progress against the handover date, and every delay must show who caused it.              |

## 1. Inputs and their R1 sources

The report must be honest about what R1 can and cannot know. R1 has no scheduling engine (R2), no worker attendance (R3) and no contract dates (spec 05, R2).

| Input                        | R1 source                                                                                                                                                  | What R1 does **not** have                                                                                                                                                                                                     |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Work structure               | `wbs_nodes` from the project-structure slice (spec 01 §4.2, R-47, R-48: uppercase codes, 32 levels, one root) plus `wbs_progress_config` (this design, §8) | Schedule activities, logic and critical path (R2). A WBS leaf of type `activity` is the unit of progress.                                                                                                                     |
| Weights                      | A weight set (§2.2): equal by default, or manual basis points, or loaded from the baseline CSV                                                             | Cost-derived weights from BOQ and cost loading (R2). R2 proposals never read contract values (§2.2, open question Q-1).                                                                                                       |
| Claimed progress             | `progress_entry` rows, created from DSR work lines (spec 03 §4.2 `dsr_work_line`) or directly on the progress entry sheet                                  | Quantities linked to BOQ items (R2).                                                                                                                                                                                          |
| Certified progress           | `progress_verification` rows by the consultant (`progress:verify`)                                                                                         | Accepted-quantity port P-05 for IPC (R2).                                                                                                                                                                                     |
| Daily logs                   | `daily_site_report` and its manpower, equipment, hindrance and visitor lines (spec 03 §4.2)                                                                | Worker-level attendance (R3). **Manpower and equipment are declared headcounts and hours**, and the report labels them `dsr_declared`. They are not verified against attendance.                                              |
| Meetings                     | `meeting`, `minutes_version`, `action_item`, `decision` (spec 03 §4.4). The report shows the open-action counts and links the last approved minutes.       | Nothing missing for R1.                                                                                                                                                                                                       |
| Photos                       | `photo_capture` (spec 03 §4.2, U-18 evidence metadata) selected as key photos                                                                              | 360° and drone overlays (R2).                                                                                                                                                                                                 |
| Weather                      | `weather_observation` and DSR `site_status` (spec 03 §4.2, E-19)                                                                                           | Statutory thresholds are rule-pack data from spec 04 (`hse.midday_break`). Without them the report lists recorded weather events and non-working days and applies no threshold.                                               |
| Milestones                   | `milestone` rows (§8) created from a **stage template** (§4.4) or by hand. The countdown target is the taking-over certificate milestone.                  | Contract dates from spec 05 (R2). In R1 the contractor enters planned dates and the consultant and developer acknowledge them when the baseline is locked.                                                                    |
| Delays                       | `dsr_hindrance` and `delay_event` (WSH time and impact only). Subcontractor-attributed delays are included (L-039, spec 01 R-66).                          | The evidence chain and EOT pack (R2, U-23). The cost half of a delay is a CON row and never enters this module (spec 01 R-67).                                                                                                |
| Look-ahead                   | `look_ahead_item` manual list (spec 03 §4.3, R1-lite)                                                                                                      | Constraint analysis through `ConstraintProvider` (R2, P-04).                                                                                                                                                                  |
| Baseline                     | `baseline_programme` loaded from CSV at project start and locked (§3.1, §3.2)                                                                              | P6 and MS Project logic, float calculation and recovery schedules (R2). **Float is only the number the contractor supplies in the CSV**, so the "float consumed" alert is evaluated only for activities that carry it (§4.2). |
| Authority and client formats | Report profiles as rule-pack data (ADR-0006, `@pm/rules`)                                                                                                  | Real forms. Every government profile is `template_pending` (spec 03 §7.7).                                                                                                                                                    |

## 2. Physical progress computation

### 2.1 Units and vocabulary

| Term        | Meaning                                                                                                          | Type                        |
| ----------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------- |
| Leaf        | A WBS node with no children. Progress is entered on leaves only.                                                 | n/a                         |
| `ppm`       | Progress of one node: 0 to 1,000,000, where 1,000,000 is 100%.                                                   | integer                     |
| `bp`        | Weight among siblings: 1 to 10,000. Also the reporting precision for percentages (1 bp = 0.01%).                 | integer                     |
| `nano`      | Effective weight of a leaf in the whole project: 0 to 1,000,000,000. Σ over all leaves is exactly 1,000,000,000. | integer (bigint)            |
| `num(X, t)` | `Σ nano(L) × ppm(L, t)` over the leaves `L` under node `X` at date `t`.                                          | bigint, at most about 10^15 |
| `wsub(X)`   | `Σ nano(L)` over the leaves under `X`.                                                                           | bigint                      |

Rounding function used everywhere: `roundHalfUpDiv(a, b) = floor((2a + b) / (2b))` for non-negative integers. Domain code uses `bigint` for every product and converts to a `number` only after the division. A percentage is shown as `roundHalfUpDiv(ppm, 100)` bp, which the UI formats with two decimals.

### 2.2 Weight sets

A **weight set** gives every non-root node a weight among its siblings. It is created as a draft, edited, validated and **activated**. An active set is immutable. A change creates a new version.

Weight bases:

| Basis             | How the numbers arrive                                                                                                                                                                                                                                                                                                                                                                   | R1                                                    |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `equal`           | System-generated. Siblings share 10,000 bp by largest remainder: `base = floor(10000 / n)`, the remainder goes one bp each to the first `r` siblings in ascending `(sort_order, code)`.                                                                                                                                                                                                  | Default when no set was ever activated (spec 03 R-9). |
| `manual`          | The planner types bp (or percent with two decimals, converted to bp). A helper "normalise" button rescales a draft to 10,000 by largest remainder.                                                                                                                                                                                                                                       | Yes                                                   |
| `effort`          | The planner imports planned effort per leaf (man-hours, from the baseline CSV column `effort_hours`). The set is `effort_i / Σ effort` among siblings, converted to bp by largest remainder. Man-hours are programme data, not cost.                                                                                                                                                     | Yes                                                   |
| `manual_declared` | The planner types weights, or loads the CSV `weight_pct` column. **A weight expresses programme importance, not price.** It may come only from main-contract or programme data (never from a subcontract). The system stores only the resulting bp and never stores or looks up a price. The entry screen shows the notice "These weights are visible to the consultant and the client." | Yes                                                   |
| `bac_proposed`    | R2 proposal from budget at completion.                                                                                                                                                                                                                                                                                                                                                   | R2, and subject to open question Q-1.                 |

Validation (all run at activation, on the whole tree, in one transaction):

1. Every node that has children has weights for exactly its children. Error `PROGRESS_WEIGHT_INCOMPLETE`.
2. Each weight is an integer from 1 to 10,000. Error `PROGRESS_WEIGHT_NOT_POSITIVE`.
3. The weights of every sibling group sum to exactly 10,000. Error `PROGRESS_WEIGHT_SUM_INVALID`, with the parent code and the actual sum in the problem extensions.
4. The result is deterministic: activating the same weights twice gives the same `tree_sha256`.

Effective weights are computed once at activation, stored on the leaf rows of the set, and never recomputed on read.

1. Exact leaf weight: `W(L) = Π (bp / 10000)` along the path from the root. Use `bigint` fractions with denominator `10000^depth`.
2. `nano(L) = floor(W(L) × 10^9)`.
3. Let `D = 10^9 − Σ nano(L)`. Give one nano to each of the `D` leaves with the largest fractional parts `frac(W(L) × 10^9)`. Ties go to the leaf that sorts first by its path of `(sort_order, code)`.
4. A leaf whose `nano` is 0 raises the warning `PROGRESS_WEIGHT_NEGLIGIBLE` and counts for nothing. That happens only when the product of the path weights is below one part in 10^9.

A node added after activation has no weight in the active set. It is **excluded** from the roll-up and shown in the planner's inbox as "unweighted". The system opens a draft successor set that already contains the new node with an equal share, and nothing changes until a person activates it.

### 2.3 Leaf methods

The method belongs to the leaf (`wbs_progress_config.progress_method`). A parent always rolls up its children (spec 03 §4.3). The four leaf methods cover "measured quantity" and "percent-complete" counting:

| Method              | Inputs on the entry                                                                                                                           | Leaf `ppm`                                                                                                                                                        | Spec                                |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `quantity_measured` | `quantity_milli`: cumulative quantity in thousandths of the node's unit of measure. The node has `total_quantity_milli`.                      | `min(roundHalfUpDiv(quantity_milli × 10^6, total_quantity_milli), 10^6)`. Over-total is capped and warned with `PROGRESS_QUANTITY_CAPPED`.                        | R-11, widened to decimal quantities |
| `units_complete`    | `quantity_milli` holds whole units × 1000. If the node is flagged `inspected`, units count only after the WIR approval (spec 04, event E-27). | Same formula.                                                                                                                                                     | R-11                                |
| `milestone_steps`   | `steps_done`: the ordinals of completed steps. Each step has `weight_bp` and the step weights sum to 10,000.                                  | `Σ weight_bp(done steps) × 100`. A sequential node rejects an out-of-order step with `PROGRESS_STEP_ORDER_INVALID`. No partial credit inside a step in R1 (R-10). | R-10                                |
| `manual_percent`    | `manual_bp`: 0 to 10,000.                                                                                                                     | `manual_bp × 100`.                                                                                                                                                | spec 03 §4.3                        |

Rules shared by every method:

- An entry holds the **cumulative** value as of its date, not a daily delta. A DSR work line carries the day's quantity, and the system turns it into the next cumulative entry (`previous cumulative + day quantity`) on behalf of the author. The source line is stored in `source_dsr_line_id`.
- The stored `claimed_ppm` is always computed by the server. The client never sends a ppm.
- Claimed progress cannot fall below the last **certified** value without a reason. Error `PROGRESS_CLAIM_BELOW_CERTIFIED` (R-12).
- A leaf value above 0 sets `actual_start` and first calls `ProgressGate.check(wbsNodeId, intent)` (P-01). A blocked check returns `PROGRESS_HOLD_POINT_BLOCKED`, which names the hold point and the releasing party (R-29). Until hold points exist the gate is open (`openProgressGate`, slice M04-2a). The quality slice that adds hold point releases closes it.
- A node cannot become a parent while it has entries. Error `PROGRESS_NODE_HAS_ENTRIES`. A planner who needs to split a leaf creates the children first on a copy and moves the history by an audited administrative command (out of R1).
- **Effective value at date `t`**: the entry with the greatest `(as_of_date ≤ t, entry_seq)`. A leaf with no entry is 0 (R-13: "carries its last value forward", and before the first entry there is nothing to carry).

### 2.4 Claimed and certified progress

| Layer     | Value of a leaf                                                                                                                                                                     | Who writes it                                  |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Claimed   | The effective `progress_entry.claimed_ppm` at the data date.                                                                                                                        | Contractor and subcontractor (`progress:edit`) |
| Certified | The effective `progress_verification.verified_ppm` at the data date. **A leaf that was never verified is 0.** A rejected verification leaves the previous certified value in force. | Consultant (`progress:verify`)                 |

The two layers are rolled up separately with the same weights and the same function. **A certified roll-up never mixes in a claimed value** (R-12, AC-14). An `accepted` verification stores the claimed value. An `adjusted` verification stores the consultant's value and **requires a comment** (`PROGRESS_VERIFICATION_COMMENT_REQUIRED`). For a quantity node the consultant adjusts the quantity and the server derives the ppm. Each accepted or adjusted verification publishes `progress.node_certified` (E-20).

### 2.5 Roll-up algorithm

```text
rollUp(tree, nanoByLeaf, ppmByLeaf):
  for each node X in post-order:
    num(X)  = Σ over children C of num(C)            (leaf: nano(L) × ppmByLeaf(L))
    wsub(X) = Σ over children C of wsub(C)           (leaf: nano(L))
  progress_ppm(X) = roundHalfUpDiv(num(X), wsub(X))   (wsub = 0 gives "n/a")
  reported_bp(X)  = roundHalfUpDiv(progress_ppm(X), 100)
```

Properties the implementation must prove with property tests:

1. The result lies between the minimum and the maximum of the leaf values under the node (R-9).
2. Normalising a draft whose weights were all multiplied by the same factor gives the same bp as the original draft (the integer sets themselves cannot be scaled, so the test scales the draft before normalising; R-9).
3. Adding the same constant `k` to every leaf value adds `k` to every node value (within 1 ppm).
4. `num` is linear: `num(values A) + num(values B) = num(values A + B)` exactly. This is what makes the incremental read model drift-free.
5. A package value equals the one obtained by treating the package as its own project (within 1 ppm).

### 2.6 Rounding rules

| Where                    | Rule                                                                                                                                                                                                                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Leaf ppm from quantities | `roundHalfUpDiv`, once.                                                                                                                                                                                                                                                                                             |
| Node and project ppm     | `roundHalfUpDiv(num, wsub)`, once, from exact numerators. No node value is ever re-used as an input to its parent.                                                                                                                                                                                                  |
| Reported percentage      | `roundHalfUpDiv(ppm, 100)` bp, shown with two decimals (R-13).                                                                                                                                                                                                                                                      |
| Variance in points       | `reported_bp(actual) − reported_bp(planned)` in bp, shown as points with two decimals. Computed from the **rounded** reported values so the numbers on a page add up.                                                                                                                                               |
| Ratios (adherence)       | `roundHalfUpDiv(actual_ppm × 10000, planned_ppm)` bp. Absent when planned is 0.                                                                                                                                                                                                                                     |
| Dates and days           | Dates are Asia/Dubai calendar dates. Forecast days are rounded once with `roundHalfUpDiv`, from the exact fraction `remaining × 7 × weeks / gained`, and displayed as whole days. Rounding a milli-day value first and then the days would double round (22.4996 days would become 22.500, then 23, instead of 22). |

### 2.7 Worked examples (these become tests)

All figures are exact. `WE-n` ids are the test names' prefixes.

**WE-1: AC-11 with weights in bp.** Package A weight 6,000 bp at 50.00% (500,000 ppm), package B 4,000 bp at 25.00% (250,000 ppm), both leaves. `nano(A) = 600,000,000`, `nano(B) = 400,000,000`. `num = 600,000,000 × 500,000 + 400,000,000 × 250,000 = 4.0 × 10^14`. Overall `= 4.0 × 10^14 / 10^9 = 400,000 ppm = 40.00%`.

**WE-2: three-level golden vector.** Tree: root `P`; `A` (6,000 bp) and `B` (4,000 bp); `A1` 5,000, `A2` 3,000, `A3` 2,000 under `A`; `B1` 7,000, `B2` 3,000 under `B`.

| Leaf | Path weight | `nano`      | Method and input                                                       | Leaf ppm                     |
| ---- | ----------- | ----------- | ---------------------------------------------------------------------- | ---------------------------- |
| A1   | 0.6 × 0.5   | 300,000,000 | `units_complete`, 18 of 24                                             | 750,000                      |
| A2   | 0.6 × 0.3   | 180,000,000 | `milestone_steps` 3,000 / 2,000 / 4,000 / 1,000 bp, the first two done | 500,000                      |
| A3   | 0.6 × 0.2   | 120,000,000 | `manual_percent` 2,000 bp                                              | 200,000                      |
| B1   | 0.4 × 0.7   | 280,000,000 | `quantity_measured`, 1,250.500 of 3,000.000 m³                         | 416,833 (416,833.33 rounded) |
| B2   | 0.4 × 0.3   | 120,000,000 | `manual_percent` 0                                                     | 0                            |

- `num(A) = 3.39 × 10^14`, `wsub(A) = 600,000,000`, so A = **565,000 ppm = 56.50%** (5,650 bp).
- `num(B) = 116,713,240,000,000`, `wsub(B) = 400,000,000`, so B = 291,783 ppm = **29.18%** (2,918 bp; 291,783 / 100 = 2,917.83).
- `num(P) = 455,713,240,000,000`, `wsub(P) = 10^9`, so P = 455,713 ppm = **45.57%** (4,557 bp).

**WE-3: claimed against certified on the same tree.** The consultant adjusts A1 to 600,000 ppm (claimed 750,000, comment required), accepts A2 (500,000) and A3 (200,000), and has not yet verified B1 or B2 (0). `300M × 600,000 = 1.8 × 10^14`, `180M × 500,000 = 9.0 × 10^13` and `120M × 200,000 = 2.4 × 10^13` sum to `2.94 × 10^14`, which is 294,000 ppm. Certified overall `= 294,000 ppm = 29.40%` while claimed overall is 45.57%. The certified column never shows 45.57%.

**WE-4: half-up at the reporting precision.** A `units_complete` leaf at 2,469 of 20,000 units is 123,450 ppm exactly, which is 1,234.5 bp. It is reported as **1,235 bp (12.35%)**, not 12.34%.

**WE-5: remainder distribution.** `equal` weights for 3 siblings: `[3334, 3333, 3333]`. For 7 siblings: `[1429, 1429, 1429, 1429, 1428, 1428, 1428]` (sum 10,000). Three equal leaves directly under the root carry `[3334, 3333, 3333]` bp, so their effective weights are `[333,400,000, 333,300,000, 333,300,000]` nano. That already sums to 10^9, so no remainder is handed out. A weight of exactly 1/3 cannot be written in integer bp. The remainder rule matters from the third level down, where a path product is no longer a whole number of nano. Example: weights `[3334, 3333, 3333]` at levels 1 and 2 and four siblings of 2,500 bp at level 3 give 36 leaves. Sixteen of them have the exact weight 27,772,222.5 nano and the floors leave 8 nano short. The first eight of those in `(sort_order, code)` order get 27,772,223 and the rest 27,772,222 (test "gives the extra nano to the earlier leaf when the cut falls inside equal fractions" in `packages/progress/src/effective-weights.test.ts`).

**WE-6: quantity rounding.** 1 of 3 units is 333,333 ppm. 2 of 3 is 666,667 ppm. 3 of 3 is exactly 1,000,000.

**WE-7: invalid input.** Siblings `[6000, 3999]` fail with `PROGRESS_WEIGHT_SUM_INVALID` (sum 9,999). Siblings `[10000, 0]` fail with `PROGRESS_WEIGHT_NOT_POSITIVE`. Steps `[3000, 2000, 4000, 1000]` pass. Steps `[3000, 2000, 4000]` fail.

**WE-8: sequential steps.** A sequential node with steps 1 and 2 done rejects an entry that ticks step 4 without step 3 (`PROGRESS_STEP_ORDER_INVALID`, AC-12).

**WE-9: claim below certified.** Last certified 550,000 ppm. A new claim of 540,000 without a reason is rejected (`PROGRESS_CLAIM_BELOW_CERTIFIED`). With a reason it is stored and flagged `is_correction`.

### 2.8 Data-validation and error codes

Codes are added to the single error catalogue (standards §5). They are returned as RFC 9457 problem details.

| Code                                     | HTTP | Condition                                                                                                                                                                                                                      |
| ---------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PROGRESS_WEIGHT_INCOMPLETE`             | 422  | A parent lacks weights for some children.                                                                                                                                                                                      |
| `PROGRESS_WEIGHT_NOT_POSITIVE`           | 422  | A weight is outside 1 to 10,000.                                                                                                                                                                                               |
| `PROGRESS_WEIGHT_SUM_INVALID`            | 422  | A sibling group, or the step weights of a `milestone_steps` leaf (context `kind: steps`), does not sum to 10,000.                                                                                                              |
| `PROGRESS_WEIGHT_SET_NOT_DRAFT`          | 422  | An edit targets an active or superseded set.                                                                                                                                                                                   |
| `PROGRESS_NODE_NOT_LEAF`                 | 422  | An entry targets a node with children.                                                                                                                                                                                         |
| `PROGRESS_NODE_HAS_ENTRIES`              | 422  | A child is added under a node that has entries.                                                                                                                                                                                |
| `PROGRESS_STEP_ORDER_INVALID`            | 422  | Sequential step order broken.                                                                                                                                                                                                  |
| `PROGRESS_CLAIM_BELOW_CERTIFIED`         | 422  | A claim is below the last certified value and has no reason.                                                                                                                                                                   |
| `PROGRESS_VERIFICATION_COMMENT_REQUIRED` | 422  | An adjustment or rejection has no comment.                                                                                                                                                                                     |
| `PROGRESS_HOLD_POINT_BLOCKED`            | 422  | `ProgressGate` refused. Names the hold point and the releasing party.                                                                                                                                                          |
| `PROGRESS_PERIOD_CLOSED`                 | 422  | An entry is dated on or before the last certified data date and carries no correction reason.                                                                                                                                  |
| `PROGRESS_INPUT_INVALID`                 | 500  | A pure domain function received a malformed value (a float, a negative quantity, a bad date). A caller bug, never a user error: the API validates at the boundary first. Context carries the `field`.                          |
| `PROGRESS_TREE_INVALID`                  | 500  | The WBS node list given to the domain package has no root, two roots, a duplicate id, a missing parent, duplicate sibling codes or a cycle. A caller bug.                                                                      |
| `STALE_VERSION` (platform code)          | 409  | The caller's `If-Match` row version is old. 409 is reserved for the concurrent-change family (`STALE_VERSION`, `STEP_NOT_OPEN`, `IDEMPOTENCY_IN_PROGRESS`). Every other rule here is 422 with its own code (leader ruling R3). |

## 3. Baseline programme and S-curves

### 3.1 Import formats and what belongs in R1

L-041 says the baseline programme and milestones are loaded when the project starts. The proposal:

| Format                                                   | Parser surface                                          | Release              | Notes                                                                                                                                                                                                                                                  |
| -------------------------------------------------------- | ------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| CSV (RFC 4180, UTF-8, with or without a byte-order mark) | Smallest. A line-oriented text parser with hard limits. | **R1**               | Also the contract for the Excel template: the template is an `.xlsx` the user saves as CSV. A direct `.xlsx` upload needs a hardened streaming reader (zip bomb and formula-injection controls) and is left to a spike in slice S4. Open question Q-3. |
| Primavera P6 `.xer`                                      | Tab-delimited text with `%T`, `%F`, `%R` records.       | R2 (spec 03 §2, §10) | First schedule import. Maps `TASK`, `PROJWBS`, `CALENDAR` into the same `baseline_programme_item` model.                                                                                                                                               |
| P6 XML (PMXML)                                           | XML                                                     | R2                   | Needs an XML parser with external entities disabled.                                                                                                                                                                                                   |
| Microsoft Project XML (MSPDI)                            | XML                                                     | R2                   | The interchange path for `.mpp`, which is a closed binary (spec 03 §10).                                                                                                                                                                               |

**R1 CSV columns** (header row required, UTF-8, at most 5,000 data rows and 5 MB, decimal point `.`):

| Column                            | Required                           | Meaning                                                                                                                      |
| --------------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `wbs_code`                        | yes                                | Uppercase-normalised on input, unique per parent (spec 01 R-47).                                                             |
| `parent_wbs_code`                 | yes, empty for the root's children | Resolves the tree.                                                                                                           |
| `name_en`, `name_ar`              | `name_en` yes                      | Bilingual names.                                                                                                             |
| `node_type`                       | yes                                | `package` or `activity` (R-48).                                                                                              |
| `planned_start`, `planned_finish` | for leaves                         | ISO 8601 date, Asia/Dubai calendar date.                                                                                     |
| `weight_pct`                      | optional                           | Programme-importance weight as a percent with up to two decimals, converted to bp. Visible to the consultant and the client. |
| `effort_hours`                    | optional                           | Planned man-hours, decimal with up to three places, stored in thousandths.                                                   |
| `total_float_days`                | optional                           | The contractor's own float number from its P6 export. Informational.                                                         |
| `responsible_org`                 | for leaves                         | The name of a participant organisation. Unknown names are reported as invalid.                                               |
| `trade`                           | optional                           | Trade code from the reference list (spec 01 §4.2).                                                                           |
| `uom`, `total_quantity`           | for quantity methods               | Unit of measure (glossary C-29) and the total.                                                                               |
| `method`                          | optional                           | One of the four leaf methods. Default `manual_percent`.                                                                      |
| `milestone_code`                  | optional                           | Links the activity to a milestone it drives (§4.2).                                                                          |

Unknown columns are ignored and listed in the import report, so a P6 export can be pasted in. Predecessors are not read in R1.

As built: the client opens the import (`POST /baseline-imports` with `kind`), attaches the file to the record type `baseline_import`, then validates and commits. Only `schedule:import` reads the raw file, which may carry columns nobody else may see. A commit writes the WBS nodes, the leaf configuration, a draft weight set (declared weights where a whole group has them, else by man-hours, else equal) and a new draft baseline with its items; the file cannot define the steps of a `milestone_steps` leaf, and `milestone_code` is ignored until milestones exist (M04-5a). A weekly file goes into the newest baseline while it is a draft. The two weekly warnings (`BASELINE_HANDOVER_MISMATCH`, `BASELINE_WEEKLY_LEAF_MISMATCH`) are not given yet. A weekly curve is read linearly between its week endings, from zero a week before the first. A leaf with recorded progress keeps its method, unit and responsible company: a file that changes one is reported (`METHOD_FIXED`, `RESPONSIBLE_FIXED`), at the check and again at commit.

The import runs in three steps, each its own request. **Upload** stores the file through the attachments pipeline (ADR-0007). **Validate** parses it, writes a report of mapped, ignored and invalid rows to `baseline_import.report`, and changes nothing else. **Commit** creates or updates the WBS nodes and `wbs_progress_config` through the project-structure module's public interface and builds a draft weight set. Commit fails closed on any invalid row (`BASELINE_IMPORT_INVALID`).

### 3.2 Locking the baseline

The planner of the **preparing party** locks the baseline once the **approving party** has dealt with it. A lock writes immutable `baseline_programme_item` and `baseline_week_point` rows, the programme hash and the milestones that were present, and publishes `baseline_programme.locked.v1`. **Who prepares and who approves is a project setting**, not code: `baseline.preparerPartyType` (default `main_contractor`), `baseline.approverPartyType` (default `lead_consultant`) and `baseline.approvalMode` (`approve`, the consultant approves before the lock, or `acknowledge`, the lock happens first and the consultant and the developer record receipt). The default follows the leader's research (`docs/product/research/uae-owner-oversight-variations-delays.md` §2.1, L-045): the contractor prepares and submits the detailed programme, and the consultant (normally the Engineer) reviews it and gives or withholds a **notice of no-objection**. The contractor does not own the handover date, and the consultant does not own the programme. Mode `approve` is therefore shown on screen as "no-objection" (the stored value stays `approve`). The research reads FIDIC 1999 and 2017 clause 8.3 the same way, from industry commentary, and notes that UAE contracts are often heavily amended by particular conditions. The **FIDIC 1999 wording stays UNVERIFIED**: one commentary says the 1999 guide gives the Engineer no power to approve or withhold approval of the programme, only to notify non-compliance, and the research did not fetch the 1999 text. That is why the roles stay configurable. **No deemed no-objection timer is added**: the only deemed-consent rule the research found concerns Engineer powers that need Employer consent (FIDIC 2017), which is a different matter, so the research does not support a programme timer (Q-14). As built: only the newest draft is locked. In `approve` mode it is submitted first; what was submitted (dates, curves, weekly points, weights) is hashed, and the lock is refused if any of it differs (`BASELINE_CHANGED`). The company that submits never answers. An answer gives back the hash of what its reader was shown (`programmeSha256`) and is refused with `BASELINE_CHANGED` when something else was sent since. Lock, submit, answer, receipt, weight activation and import commit all take the project's plan lock first. The mode and the approving party type are rows of `progress_baseline_settings` (defaults `approve`, `lead_consultant`), with no route to change them yet. Milestones are not recorded at the lock until M04-5a, and the check of the handover week is not made. A lock publishes `baseline_programme.locked.v1`; nothing consumes it yet.

After the lock:

- an edit returns `BASELINE_LOCKED` (spec 03 R-21);
- a re-plan before R2 creates a new `revised` baseline, which needs a reason and notifies the consultant and the client. R2's revised baseline from an approved EOT (E-45) replaces this path;
- the S-curve and the delay alerts always compare actuals with the **current locked baseline**, and the report names the baseline version it used.

### 3.3 Where the plan comes from in R1

Spec 03 R-14 says `Planned%(t) = Σ W_i × planned_i(t)`. R1 has no schedule, so each leaf's `planned_i(t)` comes from one of two sources, in this order:

1. **A planner-entered curve** (`planned_curve_override`), cumulative ppm at dated points, linear between points. Use it for activities that are visibly not linear (for example concrete pours).
2. **Linear distribution over working days** between the leaf's baseline `planned_start` and `planned_finish`. Working days come from the calendar (spec 01 `calendar`, UAE working week and holidays as data, not code). R1 holds one calendar per tenant, so every project of an installation plans over the same one. Locking a baseline stores the weekend and the days off between its first and last date with it, frozen like its items, and the plan of a locked baseline is read from that copy only: a holiday announced later serves the next baseline, and the S-curve reads the same copy. The tenant's calendar serves a baseline that is not yet locked. The database refuses to lock programme dates without the copy.

Linear rule: let `N` be the number of working days from start to finish inclusive, and `k` the number of working days from start to `t` inclusive. Then `planned_ppm(t) = 0` before the start, `roundHalfUpDiv(k × 10^6, N)` during the activity, and `10^6` from the finish on. A non-working day carries the previous value.

The project planned value uses the same weights and the same `rollUp` function as the actual value, so the variance is meaningful (R-14). The planned numerators are stored per series point when the baseline is locked.

### 3.4 Series, points and scopes

The S-curve is a series of points. The step is weekly, anchored on the project start date. The point is the week-ending date, and the last point is the data date itself. Each point carries `claimed_num`, `certified_num` and `planned_num` over a scope. Scopes are the project root and every depth-1 package (typically at most 30). A drill-down below depth 1 is computed on demand over the subtree.

The **actual curve** for past dates is recomputed from the entry history with the **currently active weight set**, so that the curve and its plan share weights. A snapshot stores the curve exactly as it was published, with the weight set it used.

The **certified curve** is a step function. It has a point at each certified report's data date and is flat in between. It is not reconstructed from history, because certification is an event.

### 3.5 Variance, adherence and forecast

| Quantity                           | Definition                                                                                                                                                                                                                                                  |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schedule variance in points (R-15) | `SV = reported_bp(actual) − reported_bp(planned)` at the data date, shown in points. Positive means ahead.                                                                                                                                                  |
| Adherence ratio (U-53)             | `roundHalfUpDiv(actual_ppm × 10000, planned_ppm)` bp, absent when planned is 0. It is deliberately **not** called SPI, because SPI is an earned-value index (R2).                                                                                           |
| Adherence band                     | `on_track` when `SV ≥ −2.00`, `at_risk` when `−5.00 ≤ SV < −2.00`, `late` when `SV < −5.00`. Defaults. The project can change them (`project:edit`). Product defaults, not statutory.                                                                       |
| Forecast (R-16)                    | `weeks = remaining_points / recent_rate_per_week`, where the rate is `(actual_bp(now) − actual_bp(now − 4 weeks)) / 4` in points per week. Zero or negative rate gives "no forecast". The method is named on screen. Never presented as a contractual date. |

**WE-10: S-curve over four weeks.** Leaf L1 has weight 6,000 bp and leaf L2 has 4,000 bp. L1 plans a manual curve 25 / 50 / 75 / 100 percent. L2 starts in week 3 and plans 0 / 0 / 50 / 100. Claimed values: L1 20 / 45 / 60 / 80, L2 0 / 0 / 30 / 55.

| Week | Planned | Actual (claimed) | SV (points) |
| ---- | ------- | ---------------- | ----------- |
| 1    | 15.00   | 12.00            | −3.00       |
| 2    | 30.00   | 27.00            | −3.00       |
| 3    | 65.00   | 48.00            | −17.00      |
| 4    | 100.00  | 70.00            | −30.00      |

At week 4 the adherence ratio is `7000 × 10000 / 10000 = 7,000` bp (70.00%). At week 3 it is `4800 × 10000 / 6500 = 7,384.6`, reported as 7,385 bp (73.85%). With the rate of `(70.00 − 0.00) / 4 = 17.5` points per week and 30.00 points remaining at week 4, the forecast is `30 / 17.5 = 1.714` weeks, which is exactly **12 days** (`30 / 17.5 × 7`). A zero rate returns "no forecast" and never infinity.

### 3.6 Cut-off rules

All dates are Asia/Dubai calendar dates (R-32). The zone has had no daylight saving time, and the implementation still uses the time-zone database, not a fixed offset. `@pm/progress` takes calendar dates only and never sees an instant. **The conversion from an instant (`recorded_at`, the cut-off instant) to an Asia/Dubai calendar date is owned by slice S2 for stored values and by slice S3 for the cut-off and data-date checks**, which use the time-zone database through the shared date helper.

1. A **data date** `d` is the last day the report covers. It cannot be later than today.
2. The **cut-off instant** is when the contractor freezes. A snapshot includes only records with `as_of_date ≤ d` **and** `recorded_at ≤ cut-off instant`.
3. A DSR counts in the snapshot's manpower, equipment and photo sections if its `report_date ≤ d` and its status was `Submitted` or later at the cut-off. A DSR still in `Draft` is shown as a gap, never as zero.
4. A record that satisfies the date test but arrives after the cut-off is excluded and appears as a **late entry** in the next report (AC-16).
5. After a report is certified, a claim dated on or before that data date needs `is_correction` and a reason. It is listed in the next report under "corrections to a prior period" (`PROGRESS_PERIOD_CLOSED` otherwise).
6. Weather days use the DSR `report_date`, not the UTC date of the upload (R-32).
7. A frozen report's tree and curve follow one rule: work claimed up to `d`, as certified when the report is sealed. A certification decided after `d` counts, and the report says so in a note.
8. Its milestones are judged on `d` too: status, certificate, and the forecast from linked activities (work claimed and plan on `d`). A forecast typed by hand keeps no history and is sealed as stated when frozen.

### 3.7 Weekly baseline timeline and the handover marker (L-045)

The owner's first dashboard item is site progress against the handover date, drawn from a **week-by-week timeline that runs from project start to handover**. The series of §3.4 is therefore weekly, and the approved programme can be loaded at weekly granularity.

**Weekly baseline CSV** (`kind=weekly` on the same import route, same limits and three steps as §3.1, at most 520 weeks and 31 scopes):

| Column       | Required | Meaning                                                                                                                      |
| ------------ | -------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `scopeCode`  | no       | WBS code of a depth-1 package. Empty means the whole project.                                                                |
| `weekEnding` | yes      | ISO 8601 date, Asia/Dubai calendar date. Consecutive 7-day steps, no gaps, for each scope.                                   |
| `plannedPct` | yes      | Cumulative planned progress, percent with two decimals, converted to bp. Non-decreasing. The last week of a scope is 100.00. |

Validation errors fail the commit with `BASELINE_IMPORT_INVALID` (non-decreasing, ends at 100.00, consecutive weeks, scope code exists). Warnings do not block and appear in the import report: `BASELINE_HANDOVER_MISMATCH` (the last week-ending date is not in the same week as the planned handover milestone) and `BASELINE_WEEKLY_LEAF_MISMATCH` (the weekly project curve differs from the curve implied by the leaf dates by more than 2.00 points in any week).

Rules:

1. **Precedence.** Weekly points for a scope replace the linear distribution of §3.3 for that scope's planned curve. Leaf-level dates still drive the per-activity timing figures and alerts of §4.
2. **Handover date.** The handover milestone's planned date is the **contract completion date** (§4.4), not the last week of the weekly baseline. The baseline lock requires the last week to fall in the same week as that date, or an explicit override reason. An approved EOT moves the contract date and prompts a revised baseline (§3.2). **The contract-date ledger is not owned here.** The contract completion date and every approved EOT are owned by spec 05 and the variations and EOT design (PR #83). This module **reads** that ledger when it exists and **never writes** it. In R1 (no ledger yet) the baseline lock mode (`approve` or `acknowledge`, §3.2) is the only baseline control.
3. **Progress against the baseline week by week.** Each weekly point of the series carries planned, claimed and certified values and the variance in points. A week after the data date carries the planned value only.
4. **The series extends to the handover week.** It continues past the data date with planned values, and past the planned handover week only when the forecast date is later.

**Chart contract (read by the dashboards design, PR #76).** This module owns the series and the dashboards design renders it. `GET /progress/s-curve` returns one object per scope:

```ts
interface ProgressSeriesResponse {
  scope: string; // 'project' or a package WBS code
  dataDate: string;
  baselineVersion: number;
  weightSetVersion: number;
  computedAt: string;
  weeks: {
    weekEnding: string;
    certifiedBp: number | null;
    claimedBp: number | null;
    plannedBp: number;
    svPoints: number | null;
    delayCount: number;
  }[];
  handoverMarker: {
    plannedDate: string;
    initialCompletionDate: string | null;
    plannedDateSource: 'contract_ledger' | 'manual';
    forecastDate: string | null;
    certifiedDate: string | null;
    daysLeft: number | null;
  };
}
```

The chart draws the planned curve, the claimed (actual) curve to the data date, the certified step line, and a marker at the handover date. A table with the same rows is the accessible alternative. A `null` is "no value", never zero.

**WE-13: weekly baseline.** The weekly CSV for the whole project is `,2026-03-06,15.00` / `,2026-03-13,30.00` / `,2026-03-20,65.00` / `,2026-03-27,100.00`, so the planned handover week ends 2026-03-27. Claimed values are those of WE-10 (12.00, 27.00, 48.00, then none). At the data date 2026-03-20 (week 3) the payload holds `plannedBp` 1500, 3000, 6500, 10000, `claimedBp` 1200, 2700, 4800, `null`, and `svPoints` −3.00, −3.00, −17.00, `null`. The forecast uses the rate over the available history, up to 4 weeks: `(48.00 − 0.00) / 3 = 16.0` points per week, so `52.00 / 16.0 = 3.25` weeks, which is 22.75 days and rounds half-up to **23 days**. `forecastDate` is 2026-04-12 and `daysLeft` is counted from today to 2026-03-27.

## 4. Delay monitoring, alerts and milestones

### 4.1 Per-activity timing figures (R1, no network logic)

For a leaf `L` with a baseline and a data date `t`:

- `planned_ppm(t)` as in §3.3 and `actual_ppm(t)` the effective claimed value;
- **lag in working days**, in thousandths: `lag_milli = floor(max(0, planned_ppm − actual_ppm) × N × 1000 / 10^6)`;
- **carry-forward forecast finish** = baseline `planned_finish` moved later by `ceil(lag_milli / 1000)` working days. The method is named on screen: it assumes today's lag persists.

**WE-11.** `N = 20` working days, `k = 12`. `planned_ppm = 600,000`. `actual_ppm = 450,000`. `lag_milli = (600,000 − 450,000) × 20 × 1000 / 10^6 = 3,000`, which is 3.0 working days. If `total_float_days = 2`, float is consumed (`3,000 ≥ 2 × 1000`). If float is 5, it is not.

**WE-12: `activity.start_late`.** A leaf has `planned_start` Monday 2026-03-02, no progress above 0, and `start_grace_working_days = 1`, on a Monday to Friday example calendar. On Tuesday 2026-03-03 the start is one working day past, which is not **more than** the grace, so there is no alert. On Wednesday 2026-03-04 it is two working days past, so the alert opens at `watch`. After a further 3 working days (Monday 2026-03-09) with still no progress it becomes `at_risk`. An entry of 1 ppm or more on any day closes the condition, and the alert clears after two clean evaluations (§4.2).

### 4.2 Alert rules

The evaluator runs daily at 06:00 Asia/Dubai for every active project and again when a certification, a milestone change or a baseline lock happens. It is a pure function of stored data and an injected clock.

| Rule key                   | Condition                                                                                                                                                                                | Severity                                               | Subject     |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ----------- |
| `activity.start_late`      | `planned_start` is more than `start_grace_working_days` (default 1) before today and the leaf has no progress above 0.                                                                   | `watch`, then `at_risk` after a further 3 working days | leaf        |
| `activity.finish_late`     | `planned_finish < today` and the leaf is below 100%.                                                                                                                                     | `missed`                                               | leaf        |
| `activity.float_consumed`  | `total_float_days` is present and `lag_milli ≥ total_float_days × 1000`. **Not evaluated** when the contractor supplied no float: the dashboard shows "no float data".                   | `at_risk`                                              | leaf        |
| `milestone.at_risk`        | Forecast date is later than planned date and the planned date has not passed. The forecast is the maximum carry-forward finish of linked activities, else the manual `forecast_date`.    | `at_risk`                                              | milestone   |
| `milestone.missed`         | `planned_date < today` and the milestone is not certified.                                                                                                                               | `missed`                                               | milestone   |
| `project.behind`           | Adherence band is `late`.                                                                                                                                                                | `at_risk`                                              | project     |
| `delay.logged`             | A delay event is logged (E-23, status new). Fires once per event.                                                                                                                        | `watch`                                                | delay event |
| `delay.open_without_claim` | A delay event has been open more than `claim_link_working_days` (default 5) with no linked EOT or variation record. **Not evaluated** when the claim-link port (§4.5) is not registered. | `at_risk`                                              | delay event |

An alert has a state `open` or `cleared`, a `raised_at`, and the facts that triggered it (days late, name of the responsible organisation, planned and forecast dates). The facts hold **no money, no rate and no contract reference**. An alert is raised once per `(rule, subject)`, and re-raised only after it cleared. It clears after two consecutive evaluations in which the condition is false, so it does not flap. A severity change notifies again.

### 4.3 Recipients and delivery

Recipients are resolved with the party model: the party class of the participant (`developer`, `consultant`, `contractor`, `subcontractor`) and party type (for example `pmc`, `lead_consultant`, `supervision_consultant`, `main_contractor`). Each recipient must hold `progress:view` and pass the A2 and A4 scope check for the subject.

| Rule                                                                     | Always                                                                                                            | Also, when the responsible organisation is a **subcontractor**                                    |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `activity.start_late`, `activity.float_consumed`, `activity.finish_late` | The responsible organisation's project manager and foreman, the main contractor's project manager and planner     | The supervision consultant's resident engineer, the PMC, and the developer representative (L-039) |
| `milestone.at_risk`, `milestone.missed`                                  | The main contractor's project manager, the lead and supervision consultant, the PMC, the developer representative | No change                                                                                         |
| `project.behind`                                                         | The developer representative, the PMC, the consultant, the main contractor's project manager                      | No change                                                                                         |

Delivery uses ADR-0015. A person is told once per evaluation, however many alerts it opened or made worse: the planner reads `progress_alert_run.recorded.v1`, and the notification shows how many alerts the reader may see. A milestone change judges the milestones only. This module emits `progress_alert.raised.v1` and `progress_alert.cleared.v1` (§10) and registers the notification types with `commercial: false`. Classes: `watch` maps to `activity`, `at_risk` and `missed` map to `deadline` (in-app locked on, email default on). A startup check fails the build if a notification parameter schema of these types contains an amount, a rate or a contract reference. Alerts also feed the dashboard widgets: "Delays by package or subcontractor" (W33) and the progress widget (W03). Those ids exist in `PARTIES.md` of the party-model PR (#62). Drop the unverified mark here once #62 is on `main`. The dashboards design (PR #76) consumes this module's public reads (§9) and keeps no alert or progress-curve logic of its own.

A subcontractor sees its own alerts and the project overall percentage, and never another subcontractor's rows (A2).

### 4.4 Milestones and the handover countdown

A milestone is a dated point with a kind (`contractual`, `payment`, `stage`, `handover`). The payment kind is a flag only. **The amount lives in spec 05 and never in this module.** A milestone's `contract_ref` may point only to the employer-contractor contract in R2 and not to a subcontract (open question Q-4).

Stage templates come from the lifecycle research (`docs/product/research/uae-project-lifecycle.md`). R1 templates use only the stage names that research gives: **Mobilisation and enabling works**, **Construction**, **Testing and commissioning**, **Authority completion** and **Handover and taking-over** (its stages S5 to S9). The research lists a process-plant variation with mechanical completion, pre-commissioning, commissioning and performance test inside testing and commissioning, and the template for that project type uses those four names. Milestones inside construction (substructure, topping out and so on) are defined by the tenant, because the research does not name them.

The countdown target is the milestone of kind `handover`, the taking-over certificate (L-042: the platform ends at handover, so the count does not continue past it).

- `days_to_handover = planned_date − today` in calendar days, and also in working days from the calendar.
- A negative value shows "overdue by n days" until the milestone is certified.
- When the handover milestone is certified (`milestone.certified`, E-22) the counter stops and shows the certified date.
- **The planned handover date is the contract completion date.** It is read through a port owned by spec 05 and the variations and EOT design (PR #83), which keep the **contract-date ledger**: the original completion date plus each approved EOT. This module **reads the ledger and never writes it, and never derives the planned date from the forecast**. The forecast date is a separate fact, shown beside it using §3.5.

**Consumer note: `ContractDates.get`.** The read port is `ContractDates.get(viewer, { projectId, contractId?, asOf? })`, owned by the variations and EOT design (PR #83, `docs/design/variations-and-deviations.md` §6.3a) together with spec 05. It returns `{ contractId, initialCompletionDate, currentCompletionDate, adjustments: [{ seq, kind, eotRef?, daysDelta, dateAfter, decidedAt }] }`. This module defines no port of its own. The mapping is: the original date is `initialCompletionDate`, and the **planned handover date is `currentCompletionDate`**. Progress reads those two dates and, at most, `daysDelta` and `dateAfter` from the adjustments. **It never reads or stores `eotRef`**, which is why the result is time only (no amount and no EOT identifier). A frozen report stores the two dates as plain values and no reference. The countdown refreshes on the event `contract_date.adjusted.v1`.

Until `ContractDates.get` has a provider, the date is entered by the main contractor, labelled `plannedDateSource = 'manual'`, and acknowledged by the consultant and the developer at baseline lock. Once the provider returns a date it replaces the manual one, and the date then moves only through an approved EOT or variation. **A source change is never silent**: when `plannedDateSource` moves from `manual` to `contract_ledger` and the two dates differ, the system writes a one-time entry in the baseline-lock trail and notifies the baseline owner through the planner (ADR-0015). The test is `planned_handover_date_comes_from_the_ledger_not_the_forecast`, with `manual_to_ledger_date_change_writes_a_trail_entry_and_notifies`.

### 4.5 Delay cause, claim links and weather stoppages (L-045)

**Every delay shows who caused it.** The `delay_event.cause_party` value set (spec 03 §4.3) is the leader's canonical set, fixed for R1 as:

| `cause_party`     | Meaning                                                                                      | `cause_org_id`                    |
| ----------------- | -------------------------------------------------------------------------------------------- | --------------------------------- |
| `owner`           | The owner. Owner and developer are one party type.                                           | optional                          |
| `consultant`      | A consultant (lead, supervision, PMC or sub-consultant)                                      | optional                          |
| `main_contractor` | The main contractor                                                                          | the participant organisation      |
| `mep_contractor`  | The MEP contractor                                                                           | the participant organisation      |
| `subcontractor`   | A domestic or nominated subcontractor                                                        | required                          |
| `authority`       | An authority (record-only party, L-040)                                                      | optional, with the authority kind |
| `supplier`        | A supplier                                                                                   | optional                          |
| `unknown`         | The cause is not yet known. It is set later by a person, and the delay stays open meanwhile. | none                              |
| `neutral`         | No party is at fault                                                                         | none                              |

`neutral` requires `neutral_cause` (`weather`, `force_majeure`, `other`). Any other value forbids it. **There is no `mixed` value.** Concurrent causes are recorded as separate delay rows, each with one cause party, and the report counts each row once. Whether `mep_contractor` is a distinct party type or a trade of a contractor-class participant follows the party model (PR #62), and the stored value maps to the participant's class when `cause_org_id` is set (open question Q-12). Cause is an attribution **record**, and the system does not decide entitlement.

**Links to EOT and variation records.** The EOT and variation records belong to the variations design and spec 05, which reference `delay_event` (glossary C-1). This module stores **no link and no id of a claim record** (leader ruling R7). It reads them through a port:

```ts
interface DelayClaimLinks {
  forDelays(delayEventIds: string[], viewer: ViewerContext): Promise<Record<string, ClaimLink[]>>;
}
// ClaimLink = { kind: 'eot' | 'variation'; recordNumber: string; status: string; daysClaimed: number | null; daysAwarded: number | null }
```

The result is **time only** (days and status, no amounts) and is filtered for the viewer by the provider. Until the provider exists (R2) the port returns an empty map and the delay row shows "no claim record". The rule `delay.open_without_claim` is then not evaluated.

**Alerts name the responsible party.** The alert facts hold `causeParty`, `neutralCause` and, when set, `causeOrgId` with the organisation name, and never an amount. Recipients of `delay.logged` (resolved as in §4.3, each holding `progress:view` and passing the scope check):

| `cause_party`                       | Recipients                                                                                                                                                                          |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `subcontractor`                     | The subcontractor, the main contractor's project manager, the supervision consultant, the PMC, the developer representative (L-039)                                                 |
| `main_contractor`, `mep_contractor` | The main contractor's project manager, the supervision consultant, the PMC, the developer representative                                                                            |
| `consultant`                        | The lead and supervision consultant, the PMC, the developer representative, the main contractor's project manager                                                                   |
| `owner`                             | The developer representative, the PMC, the supervision consultant, the main contractor's project manager                                                                            |
| `supplier`                          | The main contractor's project manager, the supervision consultant, the PMC, the developer representative (a supplier's delay is site status and carries no price)                   |
| `unknown`                           | The main contractor's project manager and the supervision consultant, who are asked to set the cause. The message says "Cause not yet known" and names no party.                    |
| `authority`                         | The main contractor's project manager (who handles authority documents, L-040), the supervision consultant, the developer representative                                            |
| `neutral`                           | The main contractor's project manager, the supervision consultant, the developer representative. The message says "Weather (no party at fault)" and so on, and never names a party. |

**A weather stoppage is a typical neutral delay.** The daily site report (design PR #79) records the stoppage, with `site_status` `stopped` or `partial` and a `dsr_hindrance` of category `weather` over a time window (spec 03 §4.2). That hindrance proposes a `delay_event` with `cause_party = neutral` and `neutral_cause = weather`, whose start and end come from the hindrance. A person confirms it, as spec 03 §8.1 already says. The delay carries the ids of the DSR and of the hourly `weather_observation` rows in the window as evidence, and nothing else. It can support an EOT claim: the claims side reads the adverse-weather days through `WeatherDays.query` (P-11), whose thresholds are contract terms owned by spec 05, and links the claim to the delay through the port above. This module records the delay and its evidence and does not assess the claim.

**Claim links appear in live views only.** They are resolved through the port when a person looks at a live screen, and they never enter a snapshot, a controlled report, an evidence pack or a working export. A frozen, signed report must be identical for every viewer, so its hash covers exactly what was rendered, and a claim reference may be commercial and must not enter a document derived from WSH data. The report's delays section (§6.2) therefore shows only the WSH delay facts: dates, days, cause category and responsible party (the cause party, and the organisation name for a subcontractor, main contractor or MEP contractor).

### 4.6 Delays by party (`delaysByParty`, L-045)

The owner's dashboard shows who caused the delays. The overview read (§9) returns `delaysByParty`: one row per cause party and organisation, with the number of delay events and the days lost, and **no money** (L-039). The cause set is the canonical set of §4.5.

```ts
interface DelaysByPartyRow {
  causeParty:
    | 'owner'
    | 'consultant'
    | 'main_contractor'
    | 'mep_contractor'
    | 'subcontractor'
    | 'supplier'
    | 'authority'
    | 'neutral'
    | 'unknown';
  neutralCause: 'weather' | 'force_majeure' | 'other' | null; // set only when causeParty is 'neutral'
  causeOrgId: string | null;
  causeOrgName: string | null;
  delayCount: number;
  daysLost: number;
}
```

Rules:

1. **`daysLost` is the delay event's own time**: the number of Asia/Dubai calendar days from its start date to its end date inclusive, and for an open delay to the data date. It is **not** critical-path impact. That arrives in R2 as `critical_path_impact_days` (spec 03 §4.3).
2. A row groups delay events by `(causeParty, neutralCause, causeOrgId)`. Concurrent causes are separate delay events (§4.5), so each is counted in its own row. **No overall total is returned**, because overlapping causes would double count, and the widget sums per party only.
3. Rows are ordered by `daysLost` descending, then by the canonical cause order of §4.5, then by organisation name.
4. The window is from the project start to the data date. The optional query `periodFrom` limits it to a period.
5. Visibility follows the delay itself (spec 01 R-66): the consultant and the client see subcontractor delays (L-039), and a subcontractor sees only its own rows (A2). The caller needs `progress:view` and `delay_event:view` (catalogue request 6). A snapshot stores the whole-project `delaysByParty` set in the report summary, with the same WSH facts. Every read and every export by a subcontractor applies the same A2 filter, so a subcontractor sees only its own rows, as S8 does for packages (`subcontractor_export_of_delays_by_party_holds_only_own_rows`).

**WE-14.** Data date 2026-03-14. Five delay events: D1 `subcontractor` S1 from 2026-03-02 to 2026-03-04 (3 days). D2 `subcontractor` S1 on 2026-03-10 (1 day). D3 `neutral` weather on 2026-03-03 (1 day, concurrent with D1). D4 `owner`, open since 2026-03-12 (12, 13 and 14 March, 3 days). D5 `consultant` from 2026-03-05 to 2026-03-06 (2 days). The result is: S1 `subcontractor` count 2, `daysLost` 4. `owner` count 1, `daysLost` 3. `consultant` count 1, `daysLost` 2. `neutral` (`weather`) count 1, `daysLost` 1. D1 and D3 overlap on 3 March and each counts its own day. No total row exists.

## 5. Periods, snapshots, revisions and signatories

### 5.1 Entities and the life of a report

`progress_report` is one report in one profile for one period and one revision (spec 03 §4.3). `progress_snapshot` is the frozen data behind it. Freezing a period creates **one snapshot** and one report for each profile that is due, so every profile shows the same numbers (spec 03 §7.5 rule 2). A profile that becomes due later is created from the same snapshot while it is still the latest certified one.

States (spec 03 §5.4): `Frozen`, `UnderReview`, `Returned`, `Certified`, `Acknowledged`, `Issued`, `Filed`. `Live` is computed and has no row. `Superseded` is a flag set by a later revision. The approval engine drives steps, clocks and escalation through template `03.progress_certification` (ADR-0014). This module owns the domain commands the template calls (§9).

### 5.2 Two sealed layers

| Layer        | Written when                           | Sealed when      | Content                                                                                                                                                                        | Hash                                                                              |
| ------------ | -------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| Claim layer  | The contractor freezes                 | At once          | Node rows (weights, planned, claimed, last certified, method), series points, and the manpower, equipment, photo, weather, delay, milestone, look-ahead and open-item sections | `snapshot_hash`                                                                   |
| Review layer | The consultant reviews (`UnderReview`) | At certification | Per node: decision (`accepted`, `adjusted`, `rejected`), verified value, comment. Signoffs.                                                                                    | `certified_hash` = SHA-256 over `snapshot_hash` and the review lines and signoffs |

The review shows only the nodes whose claim changed since the last certified report. Unchanged nodes carry forward and are marked "unchanged since PRG-...". "Returned" produces a new snapshot attempt on the same report (`attempt_no + 1`) with a new cut-off. Earlier attempts stay readable and are marked superseded.

### 5.3 Hashing

- The hash input is the **canonical JSON** of the sealed content under RFC 8785 (JSON Canonicalization Scheme), then SHA-256.
- Only integers (all within ±(2^53 − 1)), strings, booleans, arrays and objects appear in the input. `bigint` values are decimal strings. There are no floats.
- Identifiers are lowercase UUIDs. Timestamps are UTC ISO 8601 with whole milliseconds. This follows the canonicalisation used by the audit-log design and ADR-0017 D3.
- Rows are ordered by node path then id, and points by scope then date, so the bytes do not depend on query plans.
- **Test vector** for the canonicaliser: the object `{"b":2,"a":[1,"x"]}` canonicalises to `{"a":[1,"x"],"b":2}`, and its SHA-256 is `8cbd548a32262b76a6536efe4e7ba86a0e811fcd0475d83a43e10acd0615aa37`.

### 5.4 Immutability

`progress_snapshot`, `progress_snapshot_node`, `progress_snapshot_point` and `progress_snapshot_section` have no `UPDATE`, `DELETE` or `TRUNCATE` for `pm_app`, and a trigger raises on those statements for any role, in the style of the append-only audit log. Review lines accept `UPDATE` only while the report is `UnderReview`, and a trigger enforces that. After certification they behave like the snapshot tables.

### 5.5 Revision after sign-off

A certified report is never edited. A correction creates **revision `n + 1`** of the same period and profile:

1. The contractor's project manager starts a revision with a mandatory reason (`REPORT_REVISION_REASON_REQUIRED`).
2. A new snapshot is frozen from current data and the revision runs the full path again.
3. The earlier revision gets `superseded_by_report_id` and stays visible, with a node-level diff and the reason.
4. The number is `PRG-<project>-<profile-key>-<yyyymm>-<seq>` with a revision suffix `-R2`, `-R3`.
5. A revision of a `Filed` report does not change the filing record of the original. The user records a new filing for the new revision.

### 5.6 Signatories

The profile lists the signers (`signers[]`: party, role, order, signature type, licence-reference field). Signatures are `signature_event` rows (spec 01 §5.1, U-14). In R1 these are record-level signatures. File-level PAdES sealing and UAE PASS arrive later (ADR-0017 D3). The research gives these signer rules:

| Profile or authority                                      | Signers                                                                                                                                | Source and status                                                                                                                                                                                                                    |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `generic.developer_monthly`                               | Contractor project manager submits (order 1). Consultant resident engineer certifies (order 2). Developer representative acknowledges. | Spec 03 §7.5 example. A default, not an authority rule.                                                                                                                                                                              |
| `dxb.dm.periodic_inspection`                              | The registered supervising engineer signs for the consulting office. A licence-reference field is required.                            | Dubai Municipality circular 11-6-1 of 2021, read on the Municipality's media host (spec 03 §7.2, research §2). The form fields are not published, so the profile is `template_pending`. Signature and stamp rules are not published. |
| DLD technical report                                      | A RERA-approved consultant. The product prepares the evidence pack and does **not** issue the DLD document.                            | Spec 03 §7.2 and §7.7. Name reserved, not an R1 default.                                                                                                                                                                             |
| Abu Dhabi certified technical report (Circular 9 of 2026) | The consultant **and** the contractor both sign.                                                                                       | Official announcement only (WAM, 14 Oct 2026). The circular text was not found, so **UNVERIFIED**. Name reserved.                                                                                                                    |
| Ras Al Khaimah monthly report                             | The contractor prepares and the consultant approves.                                                                                   | Law No. 12 of 2023, Art. 20(A)(2), machine translation. A repeal by Law No. 10 of 2026 is reported and unconfirmed. Name reserved.                                                                                                   |

The certifier's licence reference is stored on `progress_report_signoff.licence_ref` when the profile requires it. A required reference that is missing blocks `Certified`.

## 6. Output profiles and the document data contract

### 6.1 Profiles

Profiles are rule-pack data (ADR-0006, spec 03 §7.5) read through `@pm/rules` (PR #44). The platform team curates them and tenants change only the cosmetic layer (`report_profile:edit`). R1 ships:

| Key                          | Status                                                                                                   | Frequency                                    | Output kinds                   |
| ---------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ------------------------------ |
| `generic.developer_monthly`  | `template_pending` (a placeholder until the owner supplies the client's own format, spec 03 §7.3 item 5) | P1M, reminder 3 days before                  | `pdf`, `xlsx`, `evidence_pack` |
| `dxb.dm.periodic_inspection` | `template_pending`                                                                                       | P14D (circular 11-6-1 of 2021, spec 03 §7.2) | `pdf`, `xlsx`, `evidence_pack` |

The names `dxb.dda.safety_and_completion`, `dxb.trk.completion_pack`, `auh.dmt.certified_technical_report`, and `rak.rera.monthly_progress` are reserved and not built (spec 03 §7.7). Filing in R1 is manual: the product prepares the pack and the user files it in the authority portal, then records the filing (`progress_report:record_submission`).

The visible banner "format not officially verified" is mandatory on every export of a `template_pending` profile (R-30, AC-18). The profile key, version and `verification_status` are stored on the issued report so a re-export uses the same profile (AC-19).

**Required fields.** A required profile field with no data blocks the `Issued` transition with the list of missing fields (`REPORT_PROFILE_FIELDS_MISSING`, AC-17). A blank or a zero is never printed in its place.

### 6.2 The document data contract

This module registers templates and a data loader with the documents sub-feature (ADR-0017). It never calls a renderer. The loader returns one validated object per report.

```ts
// Source of truth is a Zod schema in @pm/contracts. The type is derived from it.
interface ProgressReportDocumentData {
  schema: 'pm.progress_report_document.v1';
  profile: {
    key: string;
    version: string;
    verificationStatus: 'verified' | 'template_pending';
    showUnverifiedBanner: boolean;
  };
  locale: 'en' | 'ar' | 'bilingual';
  digits: 'latn' | 'arab'; // the tenant setting; identifiers stay Latin
  mode: 'controlled' | 'working'; // issued report vs live view export
  report: {
    number: string;
    revisionNo: number;
    periodStart: string;
    periodEnd: string;
    dataDate: string;
    cutoffAt: string;
    snapshotHash: string;
    certifiedHash: string | null;
    baselineVersion: number;
    weightSetVersion: number;
  };
  project: { code: string; nameEn: string; nameAr: string | null; parties: PartyLine[] };
  summary: {
    overall: Triple;
    planned: Triple;
    svPoints: number;
    adherenceBp: number | null;
    band: 'on_track' | 'at_risk' | 'late';
    forecast: { method: 'recent_rate_4w'; days: number | null };
    handover: { plannedDate: string | null; daysLeft: number | null; certifiedDate: string | null };
  };
  packages: PackageRow[]; // weight bp, planned/claimed/certified bp, variance, method
  series: { scope: string; points: SeriesPoint[] }[];
  milestones: MilestoneRow[];
  weeklyTimeline: {
    weekEnding: string;
    plannedBp: number;
    claimedBp: number | null;
    certifiedBp: number | null;
    svPoints: number | null;
  }[]; // project start to handover week
  manpower: {
    source: 'dsr_declared';
    daysReported: number;
    workingDays: number;
    averageHeadcount: number | null;
    peak: number | null;
    manDays: number;
    byTrade: TradeRow[];
  };
  equipment: EquipmentRow[];
  keyPhotos: {
    derivedDocumentVersionId: string;
    capturedAt: string;
    locationCode: string;
    caption: string;
    geofence: 'INSIDE' | 'OUTSIDE_GEOFENCE' | 'UNKNOWN';
  }[];
  weather: { daysAffected: WeatherDay[]; thresholdsApplied: boolean };
  delaysByParty: DelaysByPartyRow[]; // §4.6, no money
  delays: DelayRow[]; // time and impact only, no amounts; each row has dates, days, causeParty, neutralCause and causeOrgName only, and never a claim link or reference
  openItems: {
    overdueRfis: number;
    overdueSubmittals: number;
    openActions: number;
    overdueActions: number;
  };
  lookAhead: LookAheadRow[];
  signoffs: {
    role: string;
    party: string;
    signerName: string;
    licenceRef: string | null;
    signedAt: string;
    signatureEventId: string;
  }[];
  missingFields: string[]; // non-empty means the report cannot be issued
}
```

`Triple` holds `{ certifiedBp, claimedBp }`, with `certifiedBp` first (planned has `plannedBp` only). Every number is an integer in bp, ppm or days. There is no money anywhere in the type, by design (DD-3, L-039). The contract changes only by version: a field addition is additive within `v1`, a removal is `v2`.

Rules for the loader:

- **Controlled** documents (certified and issued reports) are rendered from the stored snapshot only, in one transaction, so a certified report cannot drift. They use the PDF/A-2u archival profile and go to object storage with object lock (ADR-0017 D3, ADR-0012). **Working** exports (the live view as PDF or Excel) are computed from live data, carry a visible "LIVE, NOT CERTIFIED" mark, and use no archival profile.
- Exports use the same viewer-scoped queries as the API and the same masking (threat T-30). A subcontractor can export its own packages from the live view only. The controlled certified PDF is the whole-project record, and its export needs `progress_report:export`.
- Photos in the pack are **derived copies**. The original is never changed (R-8). Faces are not blurred in R1, so an export to an authority needs a manual check (spec 03 §4.6).
- Charts are drawn as SVG by the template, because the renderer runs with scripts disabled (ADR-0017 D1).
- The Excel output goes through the `SpreadsheetWriter` port with formula-injection protection (ADR-0017 D4). The data contract above is the only input.
- The job stores a render snapshot: the canonical data, template id and version, locale, digits and font hashes (ADR-0017 D3). The loader's output hash is stored on the document job.
- **ADR-0017 alignment (PR #60).** Every report template declares `commercialScope: none`, and the loader is registered in the documents loader registry, so the platform can refuse a template that declares a scope it cannot hold. A controlled report renders from the **WSH snapshot only**: the loader never reads a CON row, a contract, or any table outside this module's WSH tables. Documents are requested through the unified `POST /v1/projects/{projectId}/document-jobs`, and this module adds no bespoke document route. ADR-0017 is still a proposal, so the exact request field names are **UNVERIFIED** here. The data contract above is stable regardless, and only the thin adapter that submits the job depends on ADR-0017's final names.
- **Canary test (S8).** The fixture project holds a sentinel subcontract amount in a CON row. A test renders the controlled PDF, the XLSX and the evidence pack and fails if the sentinel, or any rendering of it, appears in any of them or in their metadata.

### 6.3 Evidence pack

A zip with an index PDF: the certified report, the DSR index for the period, key photos (derived copies with capture time and location), minutes of the last meetings, and any attachments a profile requires. The index lists each file with its SHA-256.

### 6.4 AI and the report (L-048)

The assistant that answers from project records (L-048, ADR-0008 Amendment 2, which is still in progress, so its exact names are **UNVERIFIED** here) reads progress only through the public reads of §9, **as the asking user**, so it gets the same scope, the same labels (certified first, claimed by contractor second) and no CON data. It cites the records it used. It is read-only in R1: it cannot create a progress entry, a verification, an alert, a snapshot or a report. A drafted progress narrative (spec 03 §11) is a suggestion that a person adopts as their own text, and no AI output changes certified progress or issues a report.

## 7. Client remote oversight

The oversight view (U-41, L-041) is one endpoint and one dashboard template for the `developer` and `pmc` classes (and `cost_consultant` read-only). It shows:

| Block              | Source                                                                                                                      | Note                                                                 |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Progress           | Headline **certified** percentage (`certifiedBp`), then planned, then claimed by contractor (secondary), SV in points, band | No cost values. The headline is certified progress, never the claim. |
| Time to handover   | §4.4 countdown, with the forecast date beside it                                                                            | Stops at the taking-over certificate (L-042).                        |
| Timeline adherence | Band and adherence ratio                                                                                                    | R2 adds the SPI-based forecast (U-53).                               |
| Open issues        | Open alerts by severity, open blockers (U-38, when it exists), overdue actions                                              |                                                                      |
| Top delays         | The five most impactful open `delay_event` rows with the responsible party                                                  | **Subcontractor delays are included** (L-039). Time and impact only. |
| Reporting health   | Last DSR date, DSR submission compliance, last certified period                                                             |                                                                      |

The endpoint reads from this module's tables only. It has no dependency on spec 05 or spec 07 in R1, and a dependency-direction test (`dependency-cruiser`, standards §2) forbids it from being added.

### 7.1 The page, the widgets and the acceptance criteria

The unit the client sees is the **oversight band**, the first section of the `developer` and `pmc` default dashboard templates (`docs/design/dashboards-and-reports.md` section 2.6). This section's endpoint is the progress half of it. The dashboards module owns the page and its criteria (AC-U41-1 to AC-U41-6, dashboards section 12.2). They adopt the U-41 lines of `docs/product/gap-analysis-L041.md` §5.5.

| Block above        | Widget      | What this module supplies                                                                                                              |
| ------------------ | ----------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Progress           | W03         | `certifiedBp`, planned and claimed basis points, SV, band                                                                              |
| Time to handover   | W36         | The §4.4 countdown (calendar and working days), the forecast date, and "date not set" when the milestone has no date                   |
| Timeline adherence | W36         | The band and the adherence ratio                                                                                                       |
| Open issues        | W41 and W35 | Open alerts by severity and overdue actions. W41 and W35 add the counts of RFIs, NCRs, snags and the blocker list from their own ports |
| Top delays         | W33 and W37 | The five most impactful open `delay_event` rows with the responsible party, and the alerts. A subcontractor delay is included (L-039)  |
| Reporting health   | W37         | Last DSR date, DSR compliance, last certified period                                                                                   |

**No rate, price or amount reaches the page (AC-U41-2).** Every field of this endpoint is progress, time or a count. The response schema has no money field, and the field annotation lint of the dashboards design (S0) fails a field that is not annotated as non-money. The test seeds a contractor rate and a subcontract amount in the same project and scans the response, the rendered page and the exports for them.

## 8. Data model

All tables are tenant-owned. Every table carries `tenant_id`, declares `ENABLE` and `FORCE ROW LEVEL SECURITY`, uses composite foreign keys `(tenant_id, x_id)`, and declares one table class in the registry that the fitness test reads (ADR-0005 amendments, PRs #42 and #62). Progress data is **site status**, so every table is class **WSH** (workspace-shared in a project): the policy is `tenant_id` and `project_id` equal their session variables. Which party sees which row is the policy service's job (A2 on `responsible_org_id`, A4 on location), as for other WSH tables. **There is no PRV, GRT or CON table in this module and no column references a contract value.** Money does not occur in any table here.

IDs are UUIDs. Timestamps are `timestamptz` UTC. Dates are `date` in Asia/Dubai. Every table has `created_at`, `created_by`, `row_version` unless marked append-only.

### 8.1 Weights and configuration

| Table                  | Class | Key columns                                                                                                                                                                                                                                                                                                                                               | Constraints and indexes                                                                                                                                                                                                                                                                              |
| ---------------------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wbs_progress_config`  | WSH   | PK `(tenant_id, wbs_node_id)` and FK to `wbs_nodes`; `project_id`, `progress_method` (`quantity_measured`, `units_complete`, `milestone_steps`, `manual_percent`), `uom`, `total_quantity_milli`, `is_inspected`, `is_sequential`, `planned_start`, `planned_finish`, `lbs_node_id`, `trade_id`, `responsible_org_id`, `actual_start`, `total_float_days` | `CHECK (planned_finish >= planned_start)`. `CHECK` that quantity methods have `total_quantity_milli > 0`. A trigger refuses to add a child to a node that has entries. Index `(tenant_id, project_id, responsible_org_id)`. Spec 03 `progress_method_config` is folded into this table and the next. |
| `progress_method_step` | WSH   | `wbs_node_id`, `ordinal`, `name_en`, `name_ar`, `weight_bp`                                                                                                                                                                                                                                                                                               | `UNIQUE (wbs_node_id, ordinal)`. Sum of `weight_bp` per node is 10,000 (deferred constraint trigger).                                                                                                                                                                                                |
| `progress_weight_set`  | WSH   | `id`, `project_id`, `version_no`, `status` (`draft`, `active`, `superseded`), `basis`, `source_import_id`, `tree_sha256`, `activated_at`, `activated_by`, `note`                                                                                                                                                                                          | `UNIQUE (tenant_id, project_id, version_no)`. A partial unique index allows one `active` set per project. A trigger refuses edits to non-draft sets.                                                                                                                                                 |
| `progress_weight`      | WSH   | `weight_set_id`, `wbs_node_id`, `parent_node_id`, `weight_bp`, `nano` (leaves only, written at activation)                                                                                                                                                                                                                                                | PK `(weight_set_id, wbs_node_id)`. `CHECK (weight_bp BETWEEN 1 AND 10000)`. Index `(tenant_id, weight_set_id, parent_node_id)`.                                                                                                                                                                      |

### 8.2 Entries and verifications (append-only)

| Table                   | Class            | Key columns                                                                                                                                                                                                                                                                | Constraints and indexes                                                                                                                                                                                                                                                                                                                           |
| ----------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `progress_entry`        | WSH, append-only | `id`, `project_id`, `wbs_node_id`, `entry_seq` (identity, per project order), `as_of_date`, `recorded_at`, `claimed_by`, `claimed_by_org_id`, `claimed_ppm`, `quantity_milli`, `steps_done int[]`, `manual_bp`, `source_dsr_line_id`, `is_correction`, `correction_reason` | `CHECK (claimed_ppm BETWEEN 0 AND 1000000)`. `UPDATE` and `DELETE` are refused by trigger. Index `(tenant_id, project_id, wbs_node_id, as_of_date DESC, entry_seq DESC)` serves "effective value at a date". Index `(tenant_id, project_id, entry_seq)` serves the read-model consumer. Evidence attaches through the ADR-0007 attachments table. |
| `progress_verification` | WSH, append-only | `id`, `project_id`, `entry_id`, `wbs_node_id`, `report_id` (null outside a report review), `status` (`accepted`, `adjusted`, `rejected`), `verified_ppm`, `verified_quantity_milli`, `comment`, `verified_by`, `verified_by_org_id`, `verified_at`                         | `CHECK` that `adjusted` and `rejected` carry a comment. `UPDATE` and `DELETE` refused. Index `(tenant_id, project_id, wbs_node_id, verified_at DESC)`.                                                                                                                                                                                            |
| `progress_leaf_current` | WSH, derived     | PK `(tenant_id, wbs_node_id)`; `project_id`, `claimed_entry_id`, `claimed_ppm`, `claimed_as_of`, `certified_verification_id`, `certified_ppm`, `row_version`                                                                                                               | Written in the same transaction as the entry or verification. Rebuildable from the append-only tables. Index `(tenant_id, project_id)`.                                                                                                                                                                                                           |

### 8.3 Baseline, plan and series

| Table                       | Class                      | Key columns                                                                                                                                                | Constraints and indexes                                                                                                                                          |
| --------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `baseline_import`           | WSH                        | `id`, `project_id`, `document_version_id`, `format` (`csv`), `status`, `row_counts jsonb`, `report jsonb` (at most 256 KB), `imported_by`                  | Index `(tenant_id, project_id, created_at DESC)`.                                                                                                                |
| `baseline_programme`        | WSH                        | `id`, `project_id`, `kind` (`original`, `revised`), `version_no`, `weight_set_id`, `programme_sha256`, `locked_at`, `locked_by`, `reason`                  | Partial unique index: one locked `original` per project. Immutable after `locked_at`.                                                                            |
| `baseline_programme_item`   | WSH, immutable once locked | PK `(baseline_id, wbs_node_id)`; `planned_start`, `planned_finish`, `planned_working_days`, `effort_milli_hours`, `total_float_days`, `responsible_org_id` | Index `(tenant_id, baseline_id)`. R2 migrates these rows into `schedule_activity` by expand and contract.                                                        |
| `planned_curve_override`    | WSH                        | `baseline_id`, `wbs_node_id`, `point_date`, `planned_ppm`                                                                                                  | PK `(baseline_id, wbs_node_id, point_date)`. Non-decreasing in date (checked by the domain and a deferred trigger).                                              |
| `progress_series_point`     | WSH, derived               | PK `(tenant_id, project_id, scope_node_id, point_date)`; `claimed_num`, `certified_num`, `planned_num` (bigint), `wsub` (bigint), `computed_at`            | Rebuildable. Index on the primary key only.                                                                                                                      |
| `progress_series_watermark` | WSH, derived               | PK `(tenant_id, project_id)`; `last_entry_seq`, `last_verification_id`, `weight_set_id`, `baseline_id`, `computed_at`                                      | One row per project. The consumer reads and advances it in the same transaction as its point updates.                                                            |
| `baseline_week_point`       | WSH, immutable once locked | PK `(baseline_id, scope_node_id, week_ending)`; `planned_ppm`                                                                                              | `scope_node_id` is the root or a depth-1 package. Non-decreasing in `week_ending` (checked by the domain and a deferred trigger). Index on the primary key only. |

### 8.4 Milestones, look-ahead and alerts

| Table                                             | Class | Key columns                                                                                                                                                                                                                 | Constraints and indexes                                                                                                                                                                                                          |
| ------------------------------------------------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `milestone`                                       | WSH   | `id`, `project_id`, `code`, `kind`, `name_en`, `name_ar`, `stage_key`, `planned_date`, `forecast_date`, `actual_date`, `status`, `certified_by`, `certified_at`, `contract_ref` (nullable, main contract only)              | `UNIQUE (tenant_id, project_id, code)`. A partial unique index allows one milestone of kind `handover` per project. No amount column.                                                                                            |
| `milestone_activity`                              | WSH   | `milestone_id`, `wbs_node_id`                                                                                                                                                                                               | PK on both. Links driving activities.                                                                                                                                                                                            |
| `look_ahead_item`                                 | WSH   | per spec 03 §4.3, R1 columns only                                                                                                                                                                                           | Index `(tenant_id, project_id, planned_start)`.                                                                                                                                                                                  |
| `progress_alert_rule_config`                      | WSH   | PK `(tenant_id, project_id, rule_key)`; `enabled`, `params jsonb`, `row_version`                                                                                                                                            | Defaults live in code, rows exist only for overrides.                                                                                                                                                                            |
| `progress_alert`                                  | WSH   | `id`, `project_id`, `rule_key`, `subject_type`, `subject_id`, `severity`, `state`, `responsible_org_id`, `raised_at`, `cleared_at`, `clear_streak`, `facts jsonb` (S0, at most 1 KB, schema-validated), `last_evaluated_at` | Partial unique index on `(tenant_id, project_id, rule_key, subject_type, subject_id)` where `state = 'open'`. Index `(tenant_id, project_id, state, severity)`.                                                                  |
| `delay_event` (extension, table owned by spec 03) | WSH   | `cause_party` (the §4.5 value set), `neutral_cause`, `cause_org_id`, `evidence_weather_observation_ids uuid[]`, `evidence_dsr_id`                                                                                           | `CHECK` that `neutral` has `neutral_cause` and every other value has none. `cause_org_id` is required for `subcontractor`, `main_contractor` and `mep_contractor`. **No column holds a claim id, an amount or a CON reference.** |

### 8.5 Reports and snapshots

| Table                         | Class            | Key columns                                                                                                                                                                                                         | Constraints and indexes                                                                                                  |
| ----------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `progress_report`             | WSH              | Per spec 03 §4.3, plus `revision_no`, `supersedes_report_id`, `superseded_by_report_id`, `snapshot_id` (current attempt), `snapshot_hash`, `certified_hash`, `weight_set_id`, `baseline_id`, `workflow_instance_id` | `UNIQUE (tenant_id, project_id, profile_key, period_start, period_end, revision_no)`. Number is unique per tenant.       |
| `progress_snapshot`           | WSH, immutable   | `id`, `project_id`, `report_id`, `attempt_no`, `data_date`, `cutoff_at`, `snapshot_hash`, `weight_set_id`, `baseline_id`, `source_counts jsonb`                                                                     | Append-only triggers.                                                                                                    |
| `progress_snapshot_node`      | WSH, immutable   | `snapshot_id`, `wbs_node_id`, `path`, `weight_bp`, `nano`, `method`, `planned_ppm`, `claimed_ppm`, `last_certified_ppm`, `responsible_org_id`                                                                       | PK `(snapshot_id, wbs_node_id)`. Index `(tenant_id, snapshot_id, path)`.                                                 |
| `progress_snapshot_point`     | WSH, immutable   | `snapshot_id`, `scope_node_id`, `point_date`, `planned_ppm`, `claimed_ppm`, `certified_ppm`                                                                                                                         | PK on the first three.                                                                                                   |
| `progress_snapshot_section`   | WSH, immutable   | `snapshot_id`, `section_key`, `payload jsonb` (at most 2 MB, schema-validated)                                                                                                                                      | PK `(snapshot_id, section_key)`. Holds milestones, manpower, equipment, photos, weather, delays, look-ahead, open items. |
| `progress_report_review_line` | WSH              | `report_id`, `wbs_node_id`, `decision`, `verified_ppm`, `comment`, `decided_by`, `decided_at`                                                                                                                       | Updatable only while the report is `UnderReview` (trigger).                                                              |
| `progress_report_signoff`     | WSH, append-only | `report_id`, `step_key`, `signer_user_id`, `signer_org_id`, `party_class`, `role_label`, `licence_ref`, `signature_event_id`, `signed_at`                                                                           |                                                                                                                          |
| `progress_report_filing`      | WSH, append-only | `report_id`, `authority`, `portal`, `submission_ref`, `filed_at`, `file_sha256`, `recorded_by`                                                                                                                      |                                                                                                                          |
| `report_profile_layout`       | TEN              | `profile_key`, `logo_document_id`, `cover_text jsonb`, `default_language`, `default_digits`                                                                                                                         | Tenant cosmetic layer only (spec 03 §7.5 rule 1).                                                                        |

Profiles themselves are rule-pack data and not a table, so this design adds **no global table** (ADR-0005 allow-list). Milestone stage templates are versioned constants in code for the same reason.

Migrations are forward-only, with a rollback note per migration (standards §8). The R2 move from `baseline_programme_item` to `schedule_activity` uses expand and contract.

## 9. API

Every route sits under `/v1/projects/{projectId}` (ruling R5). JSON field names and query parameters are **camelCase**, matching `@pm/contracts` (ruling R1). Database columns stay `snake_case`. Lists use cursor pagination with a hard maximum of 200. Unsafe operations accept `Idempotency-Key` under the one platform store (ruling R6, `docs/api/conventions.md`, PR #71). Concurrency uses the `row_version` column: clients send it in `If-Match`, responses carry `rowVersion` and an ETag, there are no version fields in bodies, and a mismatch is `409 STALE_VERSION` (ruling R2). Errors are RFC 9457 with `code` and `requestId`. The OpenAPI 3.1 contract is the source of truth and the Zod schemas live in `@pm/contracts`.

**Id rules** (rulings R3 and R4). Each case has one test:

| Case                                                                                             | Result                  | Test name                                                                                                       |
| ------------------------------------------------------------------------------------------------ | ----------------------- | --------------------------------------------------------------------------------------------------------------- |
| `wbsNodeId`, `entryId`, `weightSetId` or any other id **in a request body** is missing or hidden | `422 REFERENCE_INVALID` | `body_wbs_node_id_unknown_returns_reference_invalid`, `body_wbs_node_id_hidden_by_a2_returns_reference_invalid` |
| An id **in the path** (`{id}`) is missing or hidden                                              | `404 NOT_FOUND`         | `path_report_id_hidden_returns_not_found`                                                                       |
| `parentId` or `scope` **in a query string** scopes a read and is missing or hidden               | `404 NOT_FOUND`         | `query_parent_id_hidden_returns_not_found`, `query_scope_unknown_returns_not_found`                             |
| The caller lacks the permission                                                                  | `403 FORBIDDEN`         | `entry_without_progress_edit_returns_forbidden`                                                                 |
| A stale `If-Match`                                                                               | `409 STALE_VERSION`     | `stale_row_version_returns_stale_version`                                                                       |
| A closed period, a locked baseline, a non-draft weight set                                       | `422` with its own code | `entry_in_closed_period_returns_period_closed`                                                                  |

**Public read interfaces consumed by the dashboards design (PR #76).** This module owns the baseline, the progress alerts, the milestones (including the handover countdown) and the progress series (leader ownership ruling). The dashboards design drops its own read-time alerts and progress curve and consumes the four named reads below. Their names and response shapes are stable within `v1`, and a change needs a new version. Every progress figure in them carries both values, labelled, never a single unlabelled percentage. **The headline of the W03 progress widget and of the owner's progress chart (L-045) is `certifiedBp`.** `claimedBp` is secondary and is labelled "claimed by contractor" in every language. In every payload `certifiedBp` is listed before `claimedBp`. The test is `w03_headline_is_certified`: the overview and series responses hold `certifiedBp` first, and a dashboard fixture with claimed 45.57% and certified 31.40% (WE-3) shows 31.40% as the headline.

**One conversion rule, defined here and not recomputed by consumers.** The API carries percentages as integer **bp** (1 bp = 0.01%), already converted from the internal ppm by `roundHalfUpDiv(ppm, 100)` (§2.6). A consumer divides by 100 only to format two decimals and never converts from ppm or rounds again. Variance is carried as `svPoints` in bp-derived points, computed from the already rounded bp values.

| Read       | Route                    | Returns                                                                                                                                                                                                              |
| ---------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overview   | `GET /progress/overview` | `certifiedBp`, `claimedBp`, `plannedBp`, `svPoints`, `adherenceBp`, `band`, forecast, handover countdown, `delaysByParty` (§4.6), `weightSetVersion`, `baselineVersion`                                              |
| Alerts     | `GET /progress/alerts`   | Open alerts with `ruleKey`, `severity`, `subject`, `responsibleOrgId`, `facts` (no money)                                                                                                                            |
| Milestones | `GET /milestones`        | Milestones with planned, forecast and actual dates, status, certification, and the handover countdown target                                                                                                         |
| Series     | `GET /progress/s-curve`  | The `ProgressSeriesResponse` of §3.7: weekly points per scope from project start to the handover week, with `plannedBp`, `claimedBp`, `certifiedBp`, `svPoints`, `delayCount`, `computedAt` and the `handoverMarker` |

| Method and path                                                                                                                    | Purpose                                                                                                                                                                                                                                                                                                                                              | Permission (scope)                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /progress/overview?asOf=`                                                                                                     | Live overall and package values: planned, claimed, certified, SV, band, forecast, countdown. `asOf` runs from 2000-01-01 to today (Asia/Dubai); a later date is 400, since nothing is certified in the future. A planned value for a future date is read from the series `GET /progress/s-curve`, built on the plan of M04-3a, never from this route | `progress:view` (A1, A2). A contractor other than the main contractor gets no whole-project view (spec 01 3.4)                                      |
| `GET /progress/nodes?parentId=&cursor=`                                                                                            | Tree page with weights and values                                                                                                                                                                                                                                                                                                                    | `progress:view` (A1, A2, A3, A4)                                                                                                                    |
| `POST /progress/entries`                                                                                                           | Record a claim for a leaf                                                                                                                                                                                                                                                                                                                            | `progress:edit` (A1, A2, A3, A4). A contractor other than the main contractor records on its own packages only; another leaf is `REFERENCE_INVALID` |
| `POST /progress/entries/{id}/verifications`                                                                                        | Accept, adjust or reject                                                                                                                                                                                                                                                                                                                             | `progress:verify` (A1, A4)                                                                                                                          |
| `GET /progress/s-curve?scope=&from=&to=`                                                                                           | Series from the read model                                                                                                                                                                                                                                                                                                                           | `progress:view`                                                                                                                                     |
| `GET /progress/weight-sets`, `GET /progress/weight-sets/{id}`, `GET /progress/weight-sets/{id}/weights`                            | The sets newest first, one set with what stands between a draft and activation, and the tree with its weights                                                                                                                                                                                                                                        | `schedule:view`; a draft is shown to contractors only                                                                                               |
| `POST /progress/weight-sets`                                                                                                       | Create a draft (basis `equal`, `manual`, `manual_declared`; an `effort` set comes from the baseline import)                                                                                                                                                                                                                                          | `wbs:edit`                                                                                                                                          |
| `PUT /progress/weight-sets/{id}/weights`                                                                                           | Replace weights in a draft                                                                                                                                                                                                                                                                                                                           | `wbs:edit`                                                                                                                                          |
| `POST /progress/weight-sets/{id}/normalise`                                                                                        | Rescale a draft by largest remainder                                                                                                                                                                                                                                                                                                                 | `wbs:edit`                                                                                                                                          |
| `POST /progress/weight-sets/{id}/activate`                                                                                         | Validate and activate                                                                                                                                                                                                                                                                                                                                | `wbs:edit`                                                                                                                                          |
| `POST /baseline-imports`                                                                                                           | Open an import; the CSV is then attached to it                                                                                                                                                                                                                                                                                                       | `schedule:import` (see §11.2)                                                                                                                       |
| `POST /baseline-imports/{id}/validate`                                                                                             | Read the attached file and report                                                                                                                                                                                                                                                                                                                    | `schedule:import`                                                                                                                                   |
| `GET /baseline-imports/{id}`                                                                                                       | Import report                                                                                                                                                                                                                                                                                                                                        | `schedule:import`                                                                                                                                   |
| `POST /baseline-imports/{id}/commit`                                                                                               | Apply a valid import                                                                                                                                                                                                                                                                                                                                 | `schedule:import`                                                                                                                                   |
| `GET /baselines`, `GET /baselines/{id}`, `GET /baselines/{id}/items`                                                               | Baselines with their steps and programme dates; a draft is shown to a non-contractor only once submitted                                                                                                                                                                                                                                             | `schedule:view`                                                                                                                                     |
| `POST /baselines/{id}/submit`                                                                                                      | Send a draft to the consultant; pins the weights in force                                                                                                                                                                                                                                                                                            | `schedule:baseline`                                                                                                                                 |
| `POST /baselines/{id}/approve`, `.../return`                                                                                       | Give no-objection, or withhold it with a reason                                                                                                                                                                                                                                                                                                      | `baseline:approve`, by the approving party type                                                                                                     |
| `POST /baselines/{id}/lock`                                                                                                        | Lock the baseline                                                                                                                                                                                                                                                                                                                                    | `schedule:baseline`                                                                                                                                 |
| `POST /baselines/{id}/acknowledge`                                                                                                 | Consultant or developer receipt                                                                                                                                                                                                                                                                                                                      | `schedule:view` plus a new `baseline:acknowledge` (§11.2)                                                                                           |
| `GET /milestones`, `POST /milestones`, `PATCH /milestones/{id}`                                                                    | Milestone CRUD                                                                                                                                                                                                                                                                                                                                       | `milestone:view`, `milestone:edit`                                                                                                                  |
| `POST /milestones/{id}/certify`                                                                                                    | Certify a milestone (E-22)                                                                                                                                                                                                                                                                                                                           | `milestone:certify`                                                                                                                                 |
| `GET /look-ahead`, `POST /look-ahead`, `PATCH /look-ahead/{id}`                                                                    | Manual list                                                                                                                                                                                                                                                                                                                                          | `look_ahead:view`, `look_ahead:edit`                                                                                                                |
| `GET /progress/alerts?state=&severity=`                                                                                            | Open alerts in scope                                                                                                                                                                                                                                                                                                                                 | `progress:view`                                                                                                                                     |
| `PUT /progress/alert-rules/{ruleKey}`                                                                                              | Thresholds                                                                                                                                                                                                                                                                                                                                           | `project:edit`                                                                                                                                      |
| `GET /oversight`                                                                                                                   | The client oversight view                                                                                                                                                                                                                                                                                                                            | `progress:view`                                                                                                                                     |
| `POST /progress-reports`                                                                                                           | Freeze a period for one or more profiles                                                                                                                                                                                                                                                                                                             | `progress_report:submit`                                                                                                                            |
| `GET /progress-reports`, `GET /progress-reports/{id}`                                                                              | List and read                                                                                                                                                                                                                                                                                                                                        | `progress_report:view`                                                                                                                              |
| `GET /progress-reports/{id}/review-lines?cursor=`                                                                                  | Lines needing a decision                                                                                                                                                                                                                                                                                                                             | `progress:verify`                                                                                                                                   |
| `PUT /progress-reports/{id}/review-lines/{nodeId}`                                                                                 | Record a decision                                                                                                                                                                                                                                                                                                                                    | `progress:verify`                                                                                                                                   |
| `POST /progress-reports/{id}/return`                                                                                               | Return to the contractor                                                                                                                                                                                                                                                                                                                             | `progress_report:certify`                                                                                                                           |
| `POST /progress-reports/{id}/certify`                                                                                              | Certify and sign                                                                                                                                                                                                                                                                                                                                     | `progress_report:certify`                                                                                                                           |
| `POST /progress-reports/{id}/acknowledge`                                                                                          | Developer acknowledgement                                                                                                                                                                                                                                                                                                                            | `progress_report:view` plus a new `progress_report:acknowledge` (§11.2)                                                                             |
| `POST /progress-reports/{id}/revisions`                                                                                            | Start a revision with a reason                                                                                                                                                                                                                                                                                                                       | `progress_report:submit`                                                                                                                            |
| `POST /document-jobs` (the unified ADR-0017 route, with `templateId` `progress_report.<profileKey>` and `recordRef` of the report) | Request a document (`202`, job id). No bespoke route.                                                                                                                                                                                                                                                                                                | `progress_report:export`                                                                                                                            |
| `POST /progress-reports/{id}/filings`                                                                                              | Record filing with an authority                                                                                                                                                                                                                                                                                                                      | `progress_report:record_submission`                                                                                                                 |

**Whose they are.** The weights and the baseline programme are the main contractor's (RULINGS §28): the resolver names its participant company as the owner, and `wbs:edit` and `schedule:*` of the project manager and the planner carry "A2 outside the main contractor". A project with two main contractors lets each of them act; a project with none answers `PROGRESS_NO_MAIN_CONTRACTOR`. A suspended main contractor reads and does not write. `manual` and `manual_declared` drafts start from the weights in force, group by group, and from the equal split where a group changed.

**Cursors.** Every list cursor is to be the signed one of conventions §2.2, from `platform/http/cursor`: bound to its list, sort order, tenant and filters, valid for 24 hours. The signing key is derived by HKDF, under the label `pm.list-cursor.v1`, from `AUTH_IP_PEPPER`, so an installation sets nothing more; changing that value only restarts open lists. A refused cursor is `CURSOR_INVALID` for every cause, and the debug log names the cause.

The node list uses it. **Follow-ups, still unsigned**, each for the owner of its module: the drawing register, the notification feed, the roster lists, the meetings list, staff documents, contracts, blockers, responsibilities, the attachment list (`platform/http/instant-cursor.ts`), submittals, tenders, form definitions and project forms (`forms/list-page.ts`), attendance devices and weather readings.

Work items for the certification steps are produced by the approval engine (E-03), so they appear in My Work.

## 10. Events

Events are thin: ids, versions, status codes, S0 or S1 facts. **No money, no personal data** (ADR-0013 D6). Delivery is the transactional outbox, at least once, ordered per aggregate, idempotent on `event_id`. Names follow `<aggregate>.<past_tense_verb>.v<major>`.

Payload keys are camelCase when serialised (ruling R1). The tables below list the integration-map field names. Rows and events in this module are WSH and carry **no amount and no id of a CON row** (ruling R7). `contract_ref` and `contractRef` are always null in R1, because spec 05 contracts arrive in R2.

### 10.1 Produced events already on the integration map

| E-id | Event                                             | When                                                                            | Payload here                                                                                                   |
| ---- | ------------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| E-20 | `progress.node_certified.v1`                      | A verification is accepted or adjusted                                          | `wbs_node_id`, `location_id`, `certified_pct` (as ppm), `quantity_done`, `unit`, `as_of`, `certifier`          |
| E-21 | `progress_report.certified.v1`                    | The consultant certifies                                                        | `report_id`, `profile_key`, `profile_version`, `period`, `overall_certified_pct`, `certifier`, `snapshot_hash` |
| E-22 | `milestone.certified.v1`                          | A milestone is certified                                                        | `milestone_id`, `kind`, `actual_date`, `certified_by`, `contract_ref` (**always null in R1**)                  |
| E-03 | `work_item.upserted.v1` and `work_item.closed.v1` | Through the approval engine for review, certification and acknowledgement steps | As on the map                                                                                                  |

### 10.2 New events requested (the leader allocates E-ids and adds them to the map)

| Proposed name                                           | When                                           | Payload                                                                                | Consumers                                                                                 |
| ------------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `progress.entry_recorded.v1`                            | An entry or verification is written            | `entry_id` or `verification_id`, `wbs_node_id`, `entry_seq`                            | This module's series builder only. Internal topic.                                        |
| `progress.weight_set_activated.v1`                      | A weight set is activated                      | `weight_set_id`, `version_no`                                                          | Series builder (full rebuild), snapshot reader cache invalidation                         |
| `baseline_programme.locked.v1`                          | A baseline is locked                           | `baseline_id`, `version_no`, `kind`                                                    | Series builder, alert evaluator, notifications (consultant and developer acknowledgement) |
| `progress_report.frozen.v1`                             | A period is frozen                             | `report_id`, `profile_key`, `period`, `snapshot_hash`                                  | Notifications (consultant), approval engine                                               |
| `progress_report.revised.v1`                            | A revision is started                          | `report_id`, `supersedes_report_id`                                                    | Notifications (all recipients of the original)                                            |
| `progress_report.issued.v1`                             | A document is exported from a certified report | `report_id`, `document_version_id`, `format`, `sha256`                                 | Audit, filing reminders                                                                   |
| `progress_alert_run.recorded.v1`                        | An evaluation opened alerts or made some worse | `run_at`, `late`, `watch`                                                              | ADR-0015 planner                                                                          |
| `progress_alert.raised.v1`, `progress_alert.cleared.v1` | The evaluator changes an alert                 | `alert_id`, `rule_key`, `subject_type`, `subject_id`, `severity`, `responsible_org_id` | ADR-0015 planner, dashboards (W03, W33)                                                   |

### 10.3 Consumed events

| E-id | Event                                                    | What this module does                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E-04 | `document.ready.v1`                                      | Completes key-photo evidence and the baseline CSV record. **Fetches** the document version for EXIF and hash.                                                                                                                                                                                                                                                                                                                                                                    |
| E-06 | `rule_pack.published.v1`                                 | Invalidates the profile cache. In-flight reports keep the pack version they stored.                                                                                                                                                                                                                                                                                                                                                                                              |
| E-07 | `participant.status_changed.v1`                          | Recomputes alert recipients and lists leaves whose responsible organisation was suspended.                                                                                                                                                                                                                                                                                                                                                                                       |
| E-18 | `dsr.locked.v1`                                          | Closes the day for the report's manpower, equipment and gap counts.                                                                                                                                                                                                                                                                                                                                                                                                              |
| E-27 | `wir.result_recorded.v1` (spec 04, number as on the map) | Counts inspected units for `units_complete` nodes flagged `inspected`.                                                                                                                                                                                                                                                                                                                                                                                                           |
| R2   | E-24, E-41, E-45, E-70, E-71                             | Out of R1. The baseline moves to the R2 schedule (E-24), contract terms arrive (E-41; in R1 the contract dates already come from the contract-date ledger through `ContractDates.get`, owned by `docs/design/variations-and-deviations.md` §6.3a, and in R2 E-41 feeds the ledger's `initial` entry in place of the manual one), the revised baseline follows an approved EOT (E-45), and EVM cost inputs arrive (E-70 and E-71). The physical S-curve never reads E-70 or E-71. |

The new consumed ports are `DelayClaimLinks.forDelays` (§4.5) and `ContractDates.get` (§4.4), both provided by the variations and EOT design (PR #83) and spec 05, and the event `contract_date.adjusted.v1` refreshes the countdown. The ports used are `ProgressGate.check` (P-01, provided by spec 03 and implemented by spec 04) and `AgendaSourceProvider` (P-06, for the "Progress" and "Look-ahead" agenda sections). P-05 `AcceptedQuantity` is R2.

## 11. Permissions

### 11.1 Strings used (exact, from spec 01 §3.3)

| String                                                                             | Use here                                                                          |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `progress:view`, `progress:edit`, `progress:verify`                                | Entries, verification, reads, alerts, oversight                                   |
| `progress_report:view`, `edit`, `submit`, `certify`, `record_submission`, `export` | Freeze, review, certify, filing, export                                           |
| `report_profile:view`, `report_profile:edit`                                       | Profile list and the tenant cosmetic layer                                        |
| `wbs:view`, `wbs:edit`                                                             | Weight sets, WBS structure                                                        |
| `lbs:view`                                                                         | Location filters                                                                  |
| `dsr:view`                                                                         | Reading DSR-derived sections                                                      |
| `evidence:view_original`                                                           | Downloading an original photo (not used by the report, which uses derived copies) |
| `project:edit`                                                                     | Alert thresholds and adherence bands                                              |
| `schedule:view`, `schedule:import`, `schedule:baseline`                            | The baseline-lite import and lock (§11.2)                                         |
| `signature:create`                                                                 | Signing at certification                                                          |
| `dashboard:view`                                                                   | The oversight template                                                            |

### 11.2 Catalogue requests

> **Landed in P-CAT.** Every request below was decided in the permission catalogue PR (branch `claude/p3-permission-catalogue`, spec 01 sections 3.3 to 3.4): accepted, accepted with a corrected name, rejected, or left as an open question. The decision table is in that PR's description. Build against the catalogue, not against this list.

These strings are missing from the catalogue or released later than R1 needs them. The leader decides. This design does not edit spec 01.

| #   | Request                                                                                                                                                                                                                                                                                                                                                                         | Why                                                                                                           |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 1   | **Release change for the owner's R1 sign-off.** Move `schedule:view`, `schedule:import` and `schedule:baseline` to R1 **for the baseline-lite subset**, with the release note "R1 CSV baseline only". Alternative: new `baseline:view`, `baseline:import`, `baseline:lock`. Recommended: the first, because R2 needs the same strings and a rename later breaks role templates. | L-041: delay alerts against the baseline programme loaded at project start (U-52).                            |
| 2   | New `baseline:acknowledge` (R1), held by the consultant and the developer classes.                                                                                                                                                                                                                                                                                              | Receipt of the baseline lock, which is not approval.                                                          |
| 3   | New `progress_report:acknowledge` (R1), held by the developer class.                                                                                                                                                                                                                                                                                                            | Spec 03 §3.2 and §5.4 give the developer "A (acknowledge)", and the catalogue has no such string for reports. |
| 4   | New `milestone:view`, `milestone:edit`, `milestone:certify` (R1). Consultant holds `certify`.                                                                                                                                                                                                                                                                                   | `milestone` has no permission in the catalogue, yet E-22 exists in R1.                                        |
| 5   | New `look_ahead:view`, `look_ahead:edit` (R1).                                                                                                                                                                                                                                                                                                                                  | Spec 03 R1-lite look-ahead list.                                                                              |
| 6   | Move `delay_event:view` and `delay_event:create` to R1.                                                                                                                                                                                                                                                                                                                         | Spec 03 §2 and §5.5 say R1 **records** delay events, and the catalogue lists the resource as R2.              |
| 7   | Confirm that `progress:view` carries the overall percentage for every project party including subcontractors (spec 03 §4.6 "progress percentages are visible to all project parties") while row-level package data stays A2-scoped.                                                                                                                                             | Matrix cell "V own package view" and the field rule disagree.                                                 |
| 8   | New `baseline:approve` (R1), held by the approving party type (default the lead consultant), used when `baseline.approvalMode` is `approve`. `baseline:acknowledge` (request 2) is used in `acknowledge` mode. Both strings are requested so the project setting can choose without a catalogue change.                                                                         | L-045: who approves the programme is configurable until the leader's research lands.                          |

## 12. Performance

Budgets (standards §11): API p95 under 300 ms. The targets below are tighter for the hot reads. **Every figure is an estimate from row counts and typical Postgres behaviour. None is measured (UNVERIFIED).** Slice S3 and slice S5 must attach `EXPLAIN (ANALYZE)` and k6 numbers on the seeded dataset (spec 01: 2 million rows per project) before merging.

### 12.1 Sizing assumptions

| Quantity                               | Typical large project | 10 times        |
| -------------------------------------- | --------------------- | --------------- |
| WBS nodes (leaves)                     | 5,000 (4,000)         | 50,000 (40,000) |
| Progress entries over the project life | 250,000               | 2,500,000       |
| Weekly series points (18 months)       | 78                    | 78              |
| Scopes (root plus depth-1 packages)    | 31                    | 100             |
| Entries written per evening (DSR rush) | about 300             | about 3,000     |

### 12.2 Options and numbers

| Option                              | Mechanism                                                                                                                             | Estimated cost (typical)                                                                                                                                          | Verdict                                                                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Live from entries                   | Scan all entries to find the effective value per leaf at each date                                                                    | 250,000 rows at about 60 bytes is 15 MB per scan. 0.5 to 1.5 s for the overview, far more for a 78-point curve                                                    | **Rejected**                                                                                                                |
| Live from the per-leaf table (DD-7) | Read 4,000 `progress_leaf_current` rows (about 320 KB, one index range scan), join the cached immutable weight set, roll up in memory | Rows 5 to 15 ms, weights cached per set id, roll-up 1 to 3 ms with `bigint`. **Total 30 to 60 ms** server-side                                                    | **Chosen for the overview and package table**                                                                               |
| Incremental ancestor read model     | Keep `num` and `wsub` on each ancestor row, update by exact deltas                                                                    | One extra write per ancestor per entry. A hot root row serialises writers: 200 writers at 15 ms each is up to 3 s tail                                            | **Held back.** Promote only if the benchmark gives overview p95 above 150 ms at 5,000 nodes or above 300 ms at 20,000 nodes |
| Incremental series (DD-7)           | A consumer applies entry deltas to `progress_series_point`                                                                            | Evening batch of 300 entries: read 300 leaf rows, aggregate the deltas in memory by date (at most 78 distinct dates), then 78 updates. **Under 200 ms per batch** | **Chosen for the S-curve**                                                                                                  |
| Nightly reconcile                   | Rebuild the series from scratch and compare                                                                                           | Scan 250,000 entries once: 2 to 5 s per project, one project at a time at 02:00 Asia/Dubai                                                                        | **Chosen** as the drift detector and repair                                                                                 |

Series deltas commute. A leaf's new value changes the points from its entry date to its next entry date by `nano × (new − old)`. The consumer applies integer deltas with `UPDATE ... SET num = num + :delta`, so batches from different leaves need no ordering between them. Order matters only per leaf, and the outbox already orders per aggregate. A batch runs per project, debounced by 5 seconds, so the S-curve lags the entry by about 10 seconds typically. The page shows `computed_at`.

### 12.3 Budgets

| Operation                            | Target                          | Notes                                                                            |
| ------------------------------------ | ------------------------------- | -------------------------------------------------------------------------------- |
| `GET /progress/overview`             | p95 ≤ 150 ms                    | Estimate 30 to 60 ms.                                                            |
| `GET /progress/s-curve`              | p95 ≤ 100 ms                    | Reads at most 78 rows per scope.                                                 |
| `GET /progress/nodes` (200 per page) | p95 ≤ 150 ms                    | Keyset pagination on the tree path.                                              |
| `POST /progress/entries`             | p95 ≤ 120 ms                    | One insert, one upsert on the leaf row, one outbox row, one `ProgressGate` call. |
| Freeze (job)                         | ≤ 10 s for 5,000 nodes          | About 7,000 snapshot rows and a 1 MB canonical hash, estimate 0.5 to 2 s.        |
| Alert evaluation per project         | ≤ 2 s                           | Reads `progress_leaf_current` and the baseline items once.                       |
| Document generation                  | As ADR-0017 (60 s render limit) | Asynchronous job with a status endpoint.                                         |

### 12.4 At ten times the load

The first thing to break is the overview read: 40,000 leaf rows is about 3 MB and an estimated 100 to 250 ms. The planned response is the ancestor read model above. The second is the nightly rebuild (about 50 s per project), which needs a per-leaf checkpoint so only leaves with entries since the last run are replayed. The third is the review screen for a snapshot with thousands of changed nodes, which is paginated and filtered by package. None of these is built before a measurement says so (standards §11: no speculative optimisation).

### 12.5 Observability

Structured logs carry `projectId`, `tenantId`, `reportId`, `snapshotId`, `weightSetId`, `entrySeq`, the error `code` and the correlation id, and never a name, a comment or a free-text value. Metrics (OpenTelemetry, bounded labels): `progress_overview_duration_seconds`, `progress_series_lag_seconds`, `progress_series_batch_size`, `progress_series_drift_total` (the reconcile found a mismatch, an alert), `progress_alert_open{rule,severity}`, `progress_freeze_duration_seconds`. A runbook entry exists for each alert. A drift finding logs `PROGRESS_READMODEL_DRIFT` at `error` with the scope and the first differing point, then repairs.

## 13. Slice plan

Each slice is one PR of under 400 changed lines of non-generated code where possible, with tests first (standards §6) and a rollback note for each migration. The slices follow the project-structure and outbox work in the handover, and **S1 needs neither of them**.

| Slice | Content                                                                                                                                                                                                                                          | Depends on              | Tests (named by behaviour)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1    | Pure domain package: `roundHalfUpDiv`, weight validation, equal and largest-remainder distribution, effective-weight calculation, the four leaf methods, `rollUp`, planned-curve functions, lag and forecast                                     | none                    | Golden vectors WE-1 to WE-9, WE-11. Property tests for the five roll-up properties in §2.5. `rounds_half_up_to_basis_point`. `sibling_weights_must_sum_to_10000`. `nano_weights_sum_to_exactly_one_billion`. A test that no function accepts or returns a float.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| S2    | Migrations and repositories for §8.1 and §8.2, RLS, append-only triggers, registry entries                                                                                                                                                       | project-structure slice | Cross-tenant read and write is refused. Composite FK refuses a node of another tenant. `UPDATE` on `progress_entry` is refused for every role. A child cannot be added to a node with entries. Fitness test: every table has a class and the right policy.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| S3    | Entry and verification commands, `ProgressGate` call, DSR-line-to-entry wiring, live `GET /progress/overview` and `nodes`, E-20                                                                                                                  | S1, S2, ADR-0013        | AC-11, AC-12, AC-13, AC-14. `claim_below_certified_is_rejected`. `blocked_hold_point_names_the_releasing_party`. `certified_rollup_ignores_claimed_values`. **Benchmark:** overview p95 at 5,000 nodes and 250,000 entries with `EXPLAIN (ANALYZE)` in the PR. The decision on the ancestor read model is made here. `w03_headline_is_certified`.                                                                                                                                                                                                                                                                                                                                                                                                   |
| S4    | Baseline CSV import (upload, validate, commit), weight-set endpoints, baseline lock and acknowledgement, planned curves                                                                                                                          | S2, ADR-0007            | CSV with a P6-style extra column is ignored and reported. A bad row fails the commit. `baseline_edit_after_lock_returns_BASELINE_LOCKED`. CSV limits (rows, size, encoding, formula-looking cells stored as text). Weekly baseline CSV: `weekly_baseline_must_be_non_decreasing_and_end_at_100`, `weekly_baseline_gap_in_weeks_is_rejected`, `handover_week_mismatch_is_a_warning`, `weekly_points_override_linear_plan_for_their_scope`, `baseline_roles_follow_project_setting`.                                                                                                                                                                                                                                                                  |
| S5    | Series read model, builder consumer, nightly reconcile, `GET /progress/s-curve`                                                                                                                                                                  | S3, S4                  | AC-15, WE-10. `series_after_backdated_entry_matches_full_rebuild`. `batch_replay_is_idempotent_on_event_id`. `weight_set_change_rebuilds_series`. Drift detection test with a deliberately corrupted point. **Benchmark** for the series. WE-13 payload: `series_runs_to_the_handover_week`, `future_weeks_carry_planned_only`, `forecast_uses_available_history_up_to_four_weeks`. `series_payload_lists_certified_before_claimed`.                                                                                                                                                                                                                                                                                                                |
| S6    | Milestones with stage templates, handover countdown, look-ahead list, alert evaluator, ADR-0015 type registration, alert endpoints                                                                                                               | S4, S5, ADR-0015        | WE-11. `subcontractor_delay_alert_reaches_consultant_and_developer` (L-039). `alert_params_contain_no_money`. `countdown_stops_at_handover_certification`. `alert_does_not_flap_inside_two_evaluations`. WE-12. Delay cause: `neutral_delay_requires_a_neutral_cause`, `subcontractor_delay_requires_cause_org`, `weather_hindrance_proposes_a_neutral_weather_delay`, `delay_alert_names_the_cause_party_without_money`, `claim_links_come_from_the_port_and_empty_in_r1`. WE-14: `delays_by_party_counts_and_days_have_no_money`, `concurrent_causes_are_counted_per_row`, `delays_by_party_uses_the_canonical_cause_set`, `subcontractor_sees_only_own_rows_in_delays_by_party`, `planned_handover_date_comes_from_the_ledger_not_the_forecast`. |
| S7    | Freeze, snapshot tables, hashing, review layer, certification, revisions, signoff, filing, E-21 and E-22                                                                                                                                         | S3, S5, S6, ADR-0014    | AC-16 (amendment after freeze leaves the snapshot unchanged), AC-20. Canonicaliser test vector from §5.3. `snapshot_tables_refuse_update_for_every_role`. `late_entry_appears_in_next_report`. `revision_keeps_the_superseded_report_readable`. `review_lines_are_locked_after_certification`.                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| S8    | `ProgressReportDocumentData` schema and loader (registered with `commercialScope: none`), `generic.developer_monthly` and `dxb.dm.periodic_inspection` profile data, templates, XLSX and evidence pack through the unified ADR-0017 document job | S7, ADR-0017            | AC-17, AC-18, AC-19. `sentinel_subcontract_amount_absent_from_pdf_xlsx_and_evidence_pack` (the canary). `template_pending_profile_carries_the_banner_in_pdf_and_xlsx`. `missing_required_field_blocks_issue`. Golden Arabic and English output (the documents team's golden tests). Export masking: a subcontractor export holds only its own packages (`subcontractor_export_of_delays_by_party_holds_only_own_rows`). Canary case for delays: `claim_reference_absent_from_snapshot_and_controlled_documents` (a sentinel EOT number returned by a stub `DelayClaimLinks` appears in the live view and in none of the snapshot rows, the PDF, the XLSX, the evidence pack or the hash input).                                                     |
| S9    | Web: progress table, S-curve chart (with a data table alternative for accessibility), review screen, report list, client oversight template                                                                                                      | S3 to S8                | axe and keyboard checks, loading, empty and error states (standards §10), a bundle budget per route, RTL snapshot tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

Slices S4, S5 and S6 can run in parallel after S3 if they own different files. S7 is the long pole.

## 14. Deviations, unverified items and open questions

### 14.1 Deviations from spec 03 (for the leader to resolve in a spec-edit PR)

| #   | Spec 03 says                                                                          | This design does                                                                                                                                        | Reason                                                                                                                                                           |
| --- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | R-9: weights are "normalised on use"                                                  | Weights are stored as integers that sum to exactly 10,000 bp per sibling group and are validated at activation. A normalise helper exists in the draft. | The brief asks for validation, and exact sums make snapshots reproducible.                                                                                       |
| 2   | R-13 and R-14: roll up level by level, `Σ W_i × planned_i(t)` with normalised weights | One flattened roll-up with integer effective weights and a single rounding                                                                              | Linear, so the series can be maintained exactly. The result differs from level-by-level rounding by at most a few ppm, below the reporting precision of 100 ppm. |
| 3   | R-10: step weights sum to 100                                                         | Step weights are in bp and sum to 10,000 (30/20/40/10 becomes 3,000/2,000/4,000/1,000)                                                                  | One unit system.                                                                                                                                                 |
| 4   | `progress_entry.units_done` in R1 and `quantity_done` in R2                           | One `quantity_milli` (thousandths) in R1 for both methods                                                                                               | `dsr_work_line.quantity_done` with `uom` already exists in R1.                                                                                                   |
| 5   | `progress_report.snapshot_hash`                                                       | Adds `certified_hash`, `revision_no`, `supersedes_report_id`, `attempt_no` on the snapshot                                                              | The two-layer seal (DD-6) and revisions (§5.5).                                                                                                                  |
| 6   | `planned_progress_curve` entity                                                       | Named `planned_curve_override`. Linear distribution is the default and needs no rows.                                                                   | Fewer rows and one rule.                                                                                                                                         |
| 7   | R1 has "a milestone `contract_ref`"                                                   | Nullable, main contract only, no amounts                                                                                                                | L-039 and L-044.                                                                                                                                                 |
| 8   | Spec 03 does not name import formats or R1 float                                      | CSV only in R1, float only as a supplied number                                                                                                         | L-041, U-52.                                                                                                                                                     |

### 14.2 Unverified

- The FIDIC 1999 programme wording (the research did not fetch the text). The cause-party mapping of an MEP contractor. The ADR-0008 Amendment 2 names.
- All figures in §12 (estimates). ADR-0017's job API names and ADR-0014's template mechanics (both are drafts). The widget ids W03 and W33 (they exist in `PARTIES.md` of PR #62, so drop this mark when #62 lands). The project-structure code (not on `main` when this was written, so table and column names for `wbs_nodes` follow spec 01 §4.2 and §10).
- Authority format facts are those of spec 03 §7.2 and §7.7 and the research file `docs/product/research/government-progress-reporting.md`. This design adds none. The following stay open from that research: the RERA percentage-of-completion guide (Administrative Resolution No. 12 of 2022) was not located, the DM periodic form and the DLD technical report template are not published, the text of Abu Dhabi Circular 9 of 2026 was not found, and no federal standard was found.
- The lifecycle research (`docs/product/research/uae-project-lifecycle.md`) is on `main`. Its stage names are used as written there. Its facts carry their own status marks and this design adds none.

### 14.3 Open questions

| #    | Question                                                                                                                                                                                                                                                                                                                                                                                          | Owner                          | Default if unanswered                                                                  |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | -------------------------------------------------------------------------------------- |
| Q-1  | R2 `bac_proposed` weights: a proposal from budget at completion would be derived from CON records, so it would be CON itself (leader ruling R7) and could not feed a WSH weight set that the consultant and the client read. May the main contractor's planner compute one from the **main contract's** budget only, with only bp stored? Or must R2 weights stay `manual_declared` and `effort`? | Leader (with the L-039 ruling) | Manual and effort only. No proposal reads CON data.                                    |
| Q-2  | A subcontractor's claim reaches the consultant directly in this design. Does the main contractor need an intermediate review step before the consultant verifies?                                                                                                                                                                                                                                 | Owner                          | No intermediate step in R1. The claim shows the submitting organisation.               |
| Q-3  | Is direct `.xlsx` upload for the baseline required in R1, or is "save as CSV" acceptable?                                                                                                                                                                                                                                                                                                         | Owner                          | CSV only. A hardened `.xlsx` reader is a spike in S4.                                  |
| Q-4  | May a milestone's `contract_ref` ever point to a subcontract? It would reveal the existence of a subcontract to the consultant.                                                                                                                                                                                                                                                                   | Leader                         | No. Main contract only.                                                                |
| Q-5  | Adherence bands: are minus 2 and minus 5 points the right defaults, and should a tenant be able to override per project?                                                                                                                                                                                                                                                                          | Owner                          | These defaults, overridable per project.                                               |
| Q-6  | Alert evaluation time (06:00 Asia/Dubai) and the grace of one working day.                                                                                                                                                                                                                                                                                                                        | Owner                          | As written.                                                                            |
| Q-7  | The weekly series step anchors on the project start. Should it anchor on a fixed weekday instead so that every project's points line up in a portfolio view?                                                                                                                                                                                                                                      | Leader                         | Project start. Revisit with the portfolio dashboard.                                   |
| Q-8  | Resolved by the leader: subcontractor DSR lines are copied into the compiled DSR with no rate or price. Manpower totals count the compiled DSR only, so there is no second copy to double count.                                                                                                                                                                                                  | Leader                         | Closed.                                                                                |
| Q-9  | Should `weight_pct` in the CSV win over `effort_hours` when both are present?                                                                                                                                                                                                                                                                                                                     | Leader                         | `weight_pct` wins, and the report names the basis `manual_declared`.                   |
| Q-10 | Who may start a revision of a certified report: the contractor's project manager only, or the consultant too?                                                                                                                                                                                                                                                                                     | Owner                          | The contractor's project manager. The consultant can only return before certification. |
| Q-11 | **Closed** by `docs/product/research/uae-owner-oversight-variations-delays.md` §2.1: the contractor prepares, the consultant gives a no-objection, and the roles stay configurable (§3.2). The FIDIC 1999 wording stays UNVERIFIED.                                                                                                                                                               | Leader                         | Closed.                                                                                |
| Q-14 | Add a deemed no-objection timer for the baseline programme? The research does not support it (its only deemed-consent finding is for Engineer powers needing Employer consent, FIDIC 2017).                                                                                                                                                                                                       | Leader                         | No timer. Add one only if a source supports it.                                        |
| Q-12 | Is `mep_contractor` a distinct party type, or a trade of a contractor-class participant? Does it need its own value in `cause_party`?                                                                                                                                                                                                                                                             | Leader (party model, PR #62)   | Keep the value and map it to the participant's class when `cause_org_id` is set.       |
| Q-13 | Shape of `DelayClaimLinks` (time-only fields, the viewer filter) is proposed here and must be agreed with the variations design. Live views only, by the leader's ruling (§4.5).                                                                                                                                                                                                                  | Leader                         | As in §4.5.                                                                            |
