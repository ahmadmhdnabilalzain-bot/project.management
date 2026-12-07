# @pm/progress

Pure TypeScript arithmetic for the live progress report. It implements slice S1 of
[`docs/design/live-progress-report.md`](../../docs/design/live-progress-report.md) (§2, §3.3, §3.5, §4.1):
rounding, weights, the roll-up over the work breakdown, planned curves, lag and forecast. It has no
database, no HTTP, no clock and no framework, and it has no runtime dependencies. The API module
that stores entries and serves the overview (slices S2 and S3) wraps it.

## Numbers

All arithmetic is integer arithmetic (design DD-1), so a figure is reproducible to the last digit.

| Unit | Meaning | Type |
| --- | --- | --- |
| `ppm` | Progress of one node, 0 to 1,000,000 (1,000,000 = 100%) | `number` |
| `bp` | Weight among siblings, 1 to 10,000. Also the reporting precision: 1 bp = 0.01% | `number` |
| `nano` | Effective weight of a leaf in the whole project. The leaves sum to exactly 1,000,000,000 | `bigint` |
| `num`, `wsub` | `Σ nano × ppm` and `Σ nano` under a node. Exact and linear | `bigint` |

Every product is formed in `bigint`, and a value is converted to `number` only after its division.
Rounding is half up (`roundHalfUpDiv`) and happens once, from exact numerators. No rounded value ever
feeds its parent, so a roll-up of rounded children is not used anywhere. Integer `bigint` was chosen
over a decimal library because every quantity is a ratio of integers and the design fixes the
precision (ppm, bp, nano), so no decimal type is needed and there is nothing to configure wrongly.

No function accepts or returns a float. A non-integer, `NaN` or `Infinity` fails with
`PROGRESS_INPUT_INVALID` and the field name.

## API

```ts
import {
  buildTree, equalWeightSet, computeEffectiveWeights, computeLeafProgress, rollUp,
  reportedBp, varianceBp, adherenceBp, adherenceBand,
} from '@pm/progress';

const tree = buildTree(nodes);                       // validates the tree, fixes sibling order
const weights = equalWeightSet(tree);                // or your own Map<nodeId, bp>
const { nanoByLeaf } = computeEffectiveWeights(tree, weights); // validates, then distributes
const { ppm } = computeLeafProgress({ method: 'manual_percent', manualBp: 2000 });
const { byNode } = rollUp(tree, nanoByLeaf, new Map([['leaf-1', ppm]]));
reportedBp(byNode.get(tree.rootId)?.ppm ?? 0);       // 1 bp = 0.01%
```

| Area | Exports |
| --- | --- |
| Rounding and guards | `roundHalfUpDiv`, `mulDivRound`, `assertInt`, `assertIntInRange` |
| Tree | `buildTree`, `isLeaf`, `leafIds`, `requireNode`, `WbsNodeInput`, `WbsTree` |
| Weights | `equalWeightsBp`, `equalWeightSet`, `distributeLargestRemainder`, `validateWeights`, `assertWeightsValid` |
| Effective weights | `computeEffectiveWeights`, `NANO_TOTAL` |
| Leaf methods | `computeLeafProgress` for `quantity_measured`, `units_complete`, `milestone_steps`, `manual_percent` |
| Claims | `evaluateClaim` (claim below certified needs a reason) |
| Roll-up | `rollUp` (run once for claimed and once for certified values) |
| Planned curves | `linearPlannedPpm`, `overrideCurvePpm`, `plannedPpmAt`, `createCalendar`, `countWorkingDays`, `addWorkingDays` |
| Reporting | `reportedBp`, `varianceBp`, `adherenceBp`, `adherenceBand` |
| Lag and forecast | `lagMilliWorkingDays`, `isFloatConsumed`, `carryForwardFinish`, `forecastDaysToComplete`, `forecastDate` |

Errors are `ProgressError` with a stable `code` and a scalar `context`. The design's codes
(`PROGRESS_WEIGHT_*`, `PROGRESS_STEP_ORDER_INVALID`, `PROGRESS_CLAIM_BELOW_CERTIFIED`) are kept.
`PROGRESS_INPUT_INVALID` and `PROGRESS_TREE_INVALID` mean a caller passed a malformed value, so they
indicate a bug upstream and map to a 5xx.

## Choices the design leaves open

- **Calendar.** The UAE working week and the holidays are data, so `createCalendar` takes the days
  off as arguments and this package hard-codes neither.
- **Override curves** interpolate in calendar days and are 0 before their first point. The design
  says only "linear between points".
- **Forecast days** round once from the exact fraction. Rounding a milli-day value first and then the
  days would double round (22.49 days would become 23).
- **Step weights** that do not sum to 10,000 use `PROGRESS_WEIGHT_SUM_INVALID`, because the error
  catalogue has no step-specific code.
- **A leaf without a weight** in the active set is excluded and listed in `excludedLeafIds`. A
  weighted leaf with no entry is 0.

## Test

```bash
pnpm --filter @pm/progress lint
pnpm --filter @pm/progress typecheck
pnpm --filter @pm/progress test     # includes the coverage gate
pnpm --filter @pm/progress build
```

- `test/golden/we-*.json` hold the worked examples WE-1 to WE-11 and WE-13 with their expected
  outputs. `test/golden.test.ts` runs each one as one test. WE-3 and the WE-5 effective-weight split
  disagree with their own inputs in the design. The fixtures record the design's figure next to the
  computed one, and a test pins the difference. See the PR description.
- `test/demo-story.test.ts` reads `docs/design/demo-seed/01-project.yaml` and checks the demo story
  (9 packages, 54.5% actual against 60.9% planned).
- `test/properties.test.ts` holds the property tests for the five roll-up properties of design §2.5
  and the effective-weight invariants, with an independent exact oracle.
- Performance is UNVERIFIED. The overview benchmark belongs to slice S3 and the series benchmark to
  S5. `countWorkingDays` walks day by day and is the first thing to replace if those benchmarks fail.
