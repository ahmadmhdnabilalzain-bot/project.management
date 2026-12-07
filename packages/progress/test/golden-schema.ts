import { z } from 'zod';

const node = z.strictObject({
  id: z.string(),
  parentId: z.string().nullable(),
  code: z.string(),
  sortOrder: z.number().int(),
});

const leafInput = z.discriminatedUnion('method', [
  z.strictObject({
    method: z.literal('quantity_measured'),
    quantityMilli: z.number().int(),
    totalQuantityMilli: z.number().int(),
  }),
  z.strictObject({
    method: z.literal('units_complete'),
    quantityMilli: z.number().int(),
    totalQuantityMilli: z.number().int(),
  }),
  z.strictObject({
    method: z.literal('milestone_steps'),
    steps: z.array(z.strictObject({ ordinal: z.number().int(), weightBp: z.number().int() })),
    doneOrdinals: z.array(z.number().int()),
    sequential: z.boolean(),
  }),
  z.strictObject({ method: z.literal('manual_percent'), manualBp: z.number().int() }),
]);

const curvePoint = z.strictObject({ date: z.string(), ppm: z.number().int() });
const base = { id: z.string(), title: z.string(), source: z.string() };
const nodeExpectation = z.strictObject({
  num: z.string(),
  wsub: z.string(),
  ppm: z.number().int(),
  reportedBp: z.number().int(),
});

export const goldenVector = z.discriminatedUnion('kind', [
  z.strictObject({
    ...base,
    kind: z.literal('rollup'),
    nodes: z.array(node),
    weightsBp: z.record(z.string(), z.number().int()),
    leaves: z.record(
      z.string(),
      z.union([z.strictObject({ input: leafInput }), z.strictObject({ ppm: z.number().int() })]),
    ),
    expected: z.strictObject({
      nano: z.record(z.string(), z.string()),
      leafPpm: z.record(z.string(), z.number().int()),
      nodes: z.record(z.string(), nodeExpectation),
    }),
    designInconsistency: z
      .strictObject({
        statedOverallPpm: z.number().int(),
        statedNum: z.string(),
        computedNum: z.string(),
        note: z.string(),
      })
      .optional(),
  }),
  z.strictObject({
    ...base,
    kind: z.literal('leaf'),
    cases: z.array(
      z.strictObject({
        input: leafInput,
        expectedPpm: z.number().int(),
        expectedReportedBp: z.number().int(),
      }),
    ),
  }),
  z.strictObject({
    ...base,
    kind: z.literal('distribution'),
    equal: z.array(
      z.strictObject({ count: z.number().int(), expected: z.array(z.number().int()) }),
    ),
    threeLeavesUnderRoot: z.strictObject({
      nodes: z.array(node),
      expectedNano: z.record(z.string(), z.string()),
      designInconsistency: z.strictObject({
        statedNano: z.record(z.string(), z.string()),
        note: z.string(),
      }),
    }),
  }),
  z.strictObject({
    ...base,
    kind: z.literal('invalid-weights'),
    siblingGroups: z.array(
      z.strictObject({
        weights: z.array(z.number().int()),
        expectedCode: z.string(),
        expectedSum: z.number().int(),
      }),
    ),
    stepGroups: z.array(
      z.strictObject({ weightsBp: z.array(z.number().int()), expectedCode: z.string().nullable() }),
    ),
  }),
  z.strictObject({
    ...base,
    kind: z.literal('leaf-error'),
    input: leafInput,
    expectedCode: z.string(),
    expectedContext: z.record(z.string(), z.number().int()),
  }),
  z.strictObject({
    ...base,
    kind: z.literal('claim'),
    lastCertifiedPpm: z.number().int(),
    cases: z.array(
      z.strictObject({
        claimedPpm: z.number().int(),
        correctionReason: z.string().optional(),
        expectedCode: z.string().optional(),
        expectedIsCorrection: z.boolean().optional(),
      }),
    ),
  }),
  z.strictObject({
    ...base,
    kind: z.literal('series'),
    weekEndings: z.array(z.string()),
    weightsBp: z.record(z.string(), z.number().int()),
    plans: z.record(z.string(), z.array(curvePoint)),
    claimedPpm: z.record(z.string(), z.array(z.number().int())),
    expected: z.strictObject({
      plannedBp: z.array(z.number().int()),
      actualBp: z.array(z.number().int()),
      varianceBp: z.array(z.number().int()),
      adherenceBp: z.strictObject({ week3: z.number().int(), week4: z.number().int() }),
      forecast: z.strictObject({
        weekIndex: z.number().int(),
        weeksBetween: z.number().int(),
        earlierBp: z.number().int(),
        days: z.number().int(),
      }),
    }),
  }),
  z.strictObject({
    ...base,
    kind: z.literal('lag'),
    workingDays: z.number().int(),
    plannedPpm: z.number().int(),
    actualPpm: z.number().int(),
    expectedLagMilli: z.number().int(),
    float: z.array(
      z.strictObject({
        totalFloatDays: z.number().int().nullable(),
        expectedConsumed: z.boolean().nullable(),
      }),
    ),
  }),
  z.strictObject({
    ...base,
    kind: z.literal('forecast'),
    dataDate: z.string(),
    currentBp: z.number().int(),
    earlierBp: z.number().int(),
    weeksBetween: z.number().int(),
    expectedDays: z.number().int(),
    expectedForecastDate: z.string(),
  }),
]);

export type GoldenVector = z.infer<typeof goldenVector>;
export type GoldenOf<K extends GoldenVector['kind']> = Extract<GoldenVector, { kind: K }>;
