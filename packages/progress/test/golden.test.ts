import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type LeafInput,
  ProgressError,
  adherenceBp,
  assertWeightsValid,
  buildTree,
  computeEffectiveWeights,
  computeLeafProgress,
  equalWeightSet,
  equalWeightsBp,
  evaluateClaim,
  forecastDate,
  forecastDaysToComplete,
  isFloatConsumed,
  lagMilliWorkingDays,
  overrideCurvePpm,
  reportedBp,
  rollUp,
  varianceBp,
} from '../src/index.js';
import { type GoldenOf, type GoldenVector, goldenVector } from './golden-schema.js';

const VECTOR_IDS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '13'] as const;

function load(id: string): GoldenVector {
  const raw: unknown = JSON.parse(
    readFileSync(new URL(`./golden/we-${id}.json`, import.meta.url), 'utf8'),
  );
  return goldenVector.parse(raw);
}

function expectProgressError(action: () => unknown, code: string): ProgressError {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(ProgressError);
    expect((error as ProgressError).code).toBe(code);
    return error as ProgressError;
  }
  throw new Error(`expected ${code} but nothing was thrown`);
}

function runRollup(vector: GoldenOf<'rollup'>): void {
  const tree = buildTree(vector.nodes);
  const weights = new Map(Object.entries(vector.weightsBp));
  const { nanoByLeaf, warnings } = computeEffectiveWeights(tree, weights);
  expect(warnings).toEqual([]);
  expect(Object.fromEntries([...nanoByLeaf].map(([id, nano]) => [id, nano.toString()]))).toEqual(
    vector.expected.nano,
  );
  expect([...nanoByLeaf.values()].reduce((a, b) => a + b, 0n)).toBe(1_000_000_000n);

  const ppmByLeaf = new Map<string, number>();
  for (const [id, leaf] of Object.entries(vector.leaves)) {
    ppmByLeaf.set(id, 'input' in leaf ? computeLeafProgress(leaf.input).ppm : leaf.ppm);
  }
  expect(Object.fromEntries(ppmByLeaf)).toEqual(vector.expected.leafPpm);

  const { byNode, excludedLeafIds } = rollUp(tree, nanoByLeaf, ppmByLeaf);
  expect(excludedLeafIds).toEqual([]);
  for (const [id, expected] of Object.entries(vector.expected.nodes)) {
    const actual = byNode.get(id);
    expect({
      num: actual?.num.toString(),
      wsub: actual?.wsub.toString(),
      ppm: actual?.ppm,
      reportedBp: actual?.reportedBp,
    }).toEqual(expected);
  }
}

function runLeaf(vector: GoldenOf<'leaf'>): void {
  for (const testCase of vector.cases) {
    const { ppm } = computeLeafProgress(testCase.input);
    expect(ppm).toBe(testCase.expectedPpm);
    expect(reportedBp(ppm)).toBe(testCase.expectedReportedBp);
  }
}

function runDistribution(vector: GoldenOf<'distribution'>): void {
  for (const group of vector.equal) {
    const shares = equalWeightsBp(group.count);
    expect(shares).toEqual(group.expected);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(10_000);
  }
  const tree = buildTree(vector.threeLeavesUnderRoot.nodes);
  const { nanoByLeaf } = computeEffectiveWeights(tree, equalWeightSet(tree));
  expect(Object.fromEntries([...nanoByLeaf].map(([id, nano]) => [id, nano.toString()]))).toEqual(
    vector.threeLeavesUnderRoot.expectedNano,
  );
}

function runInvalidWeights(vector: GoldenOf<'invalid-weights'>): void {
  for (const group of vector.siblingGroups) {
    const nodes = [
      { id: 'P', parentId: null, code: 'P', sortOrder: 0 },
      ...group.weights.map((_, i) => ({
        id: `C${i}`,
        parentId: 'P',
        code: `C${i}`,
        sortOrder: i,
      })),
    ];
    const weights = new Map(group.weights.map((bp, i) => [`C${i}`, bp]));
    const error = expectProgressError(() => {
      assertWeightsValid(buildTree(nodes), weights);
    }, group.expectedCode);
    expect(error.context['actualSum']).toBe(group.expectedSum);
  }
  for (const group of vector.stepGroups) {
    const input: LeafInput = {
      method: 'milestone_steps',
      steps: group.weightsBp.map((weightBp, i) => ({ ordinal: i + 1, weightBp })),
      doneOrdinals: [],
      sequential: true,
    };
    if (group.expectedCode === null) {
      expect(computeLeafProgress(input).ppm).toBe(0);
    } else {
      expectProgressError(() => computeLeafProgress(input), group.expectedCode);
    }
  }
}

function runLeafError(vector: GoldenOf<'leaf-error'>): void {
  const error = expectProgressError(() => computeLeafProgress(vector.input), vector.expectedCode);
  expect(error.context).toMatchObject(vector.expectedContext);
}

function runClaim(vector: GoldenOf<'claim'>): void {
  for (const testCase of vector.cases) {
    const check = {
      claimedPpm: testCase.claimedPpm,
      lastCertifiedPpm: vector.lastCertifiedPpm,
      correctionReason: testCase.correctionReason,
    };
    if (testCase.expectedCode !== undefined) {
      expectProgressError(() => evaluateClaim(check), testCase.expectedCode);
    } else {
      expect(evaluateClaim(check).isCorrection).toBe(testCase.expectedIsCorrection);
    }
  }
}

function runSeries(vector: GoldenOf<'series'>): void {
  const nodes = [
    { id: 'P', parentId: null, code: 'P', sortOrder: 0 },
    ...Object.keys(vector.weightsBp).map((id, i) => ({
      id,
      parentId: 'P',
      code: id,
      sortOrder: i,
    })),
  ];
  const tree = buildTree(nodes);
  const { nanoByLeaf } = computeEffectiveWeights(tree, new Map(Object.entries(vector.weightsBp)));
  const rootPpm = (values: Map<string, number>): number =>
    rollUp(tree, nanoByLeaf, values).byNode.get('P')?.ppm ?? Number.NaN;

  const planned: number[] = [];
  const actual: number[] = [];
  vector.weekEndings.forEach((week, index) => {
    const plannedLeaves = new Map(
      Object.entries(vector.plans).map(([id, points]) => [id, overrideCurvePpm(points, week)]),
    );
    const actualLeaves = new Map(
      Object.entries(vector.claimedPpm).map(([id, values]) => [id, values[index] ?? 0]),
    );
    planned.push(rootPpm(plannedLeaves));
    actual.push(rootPpm(actualLeaves));
  });

  expect(planned.map(reportedBp)).toEqual(vector.expected.plannedBp);
  expect(actual.map(reportedBp)).toEqual(vector.expected.actualBp);
  expect(actual.map((ppm, i) => varianceBp(ppm, planned[i] ?? 0))).toEqual(
    vector.expected.varianceBp,
  );
  expect(adherenceBp(actual[2] ?? 0, planned[2] ?? 0)).toBe(vector.expected.adherenceBp.week3);
  expect(adherenceBp(actual[3] ?? 0, planned[3] ?? 0)).toBe(vector.expected.adherenceBp.week4);

  const { weeksBetween, earlierBp, weekIndex, days } = vector.expected.forecast;
  expect(
    forecastDaysToComplete({
      currentBp: reportedBp(actual[weekIndex] ?? 0),
      earlierBp,
      weeksBetween,
    }),
  ).toEqual({ kind: 'days', days });
}

function runLag(vector: GoldenOf<'lag'>): void {
  const lag = lagMilliWorkingDays(vector.plannedPpm, vector.actualPpm, vector.workingDays);
  expect(lag).toBe(vector.expectedLagMilli);
  for (const entry of vector.float) {
    expect(isFloatConsumed(lag, entry.totalFloatDays)).toBe(entry.expectedConsumed);
  }
}

function runForecast(vector: GoldenOf<'forecast'>): void {
  const forecast = forecastDaysToComplete(vector);
  expect(forecast).toEqual({ kind: 'days', days: vector.expectedDays });
  expect(forecastDate(vector.dataDate, forecast)).toBe(vector.expectedForecastDate);
}

function run(vector: GoldenVector): void {
  switch (vector.kind) {
    case 'rollup':
      runRollup(vector);
      break;
    case 'leaf':
      runLeaf(vector);
      break;
    case 'distribution':
      runDistribution(vector);
      break;
    case 'invalid-weights':
      runInvalidWeights(vector);
      break;
    case 'leaf-error':
      runLeafError(vector);
      break;
    case 'claim':
      runClaim(vector);
      break;
    case 'series':
      runSeries(vector);
      break;
    case 'lag':
      runLag(vector);
      break;
    case 'forecast':
      runForecast(vector);
      break;
  }
}

describe('golden vectors (live-progress-report.md §2.7)', () => {
  for (const id of VECTOR_IDS) {
    const vector = load(id);
    it(`${vector.id}: ${vector.title}`, () => {
      run(vector);
    });
  }

  it('WE-5: the design states a nano split that the equal basis cannot produce', () => {
    // Open question for the design owner. Pinned so that fixing the design prompts an update here.
    const vector = load('5') as GoldenOf<'distribution'>;
    const { expectedNano, designInconsistency } = vector.threeLeavesUnderRoot;
    expect(expectedNano).not.toEqual(designInconsistency.statedNano);
    const sum = (record: Record<string, string>): bigint =>
      Object.values(record).reduce((acc, value) => acc + BigInt(value), 0n);
    expect(sum(expectedNano)).toBe(1_000_000_000n);
    expect(sum(designInconsistency.statedNano)).toBe(1_000_000_000n);
  });

  it('WE-3: the design states 314,000 ppm, which its own inputs do not produce', () => {
    // Open question for the design owner: the stated figure is arithmetically wrong. This test
    // pins the discrepancy so that fixing the design makes it fail and prompts an update here.
    const vector = load('3') as GoldenOf<'rollup'>;
    const inconsistency = vector.designInconsistency;
    expect(inconsistency).toBeDefined();
    const computed = vector.expected.nodes['P']?.num;
    expect(computed).toBe(inconsistency?.computedNum);
    expect(computed).not.toBe(inconsistency?.statedNum);
    expect(vector.expected.nodes['P']?.ppm).not.toBe(inconsistency?.statedOverallPpm);
  });
});
