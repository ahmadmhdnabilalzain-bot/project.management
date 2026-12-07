import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { RuleNotFoundError, createRuleRegistry, federal } from '../src/index.js';
import { numberRule, seal } from './fixtures/builders.js';

const KEY = 'example.property.value';
const BASE = Date.UTC(2020, 0, 1);
const toDate = (offset: number): string =>
  new Date(BASE + offset * 86_400_000).toISOString().slice(0, 10);

/** Consecutive packs [b0,b1), [b1,b2) ... with an optional gap before each, plus a probe date. */
const scenario = fc
  .tuple(
    fc.array(fc.tuple(fc.integer({ min: 0, max: 60 }), fc.integer({ min: 1, max: 400 })), {
      minLength: 1,
      maxLength: 6,
    }),
    fc.integer({ min: -30, max: 2800 }),
    fc.boolean(),
  )
  .map(([segments, probe, openEnded]) => {
    let cursor = 0;
    const packs = segments.map(([gap, length], index) => {
      const from = cursor + gap;
      const to = from + length;
      cursor = to;
      const isLast = index === segments.length - 1;
      return { from, to: isLast && openEnded ? undefined : to, value: index + 1 };
    });
    return { packs, probe };
  });

describe('resolution is exactly the interval that contains the date', () => {
  it('returns_the_value_of_the_unique_pack_in_force_and_otherwise_not_found', () => {
    fc.assert(
      fc.property(scenario, ({ packs, probe }) => {
        const registry = createRuleRegistry({
          context: 'non_production',
          packs: packs.map((p) =>
            seal({
              pack_id: `example-p${String(p.value)}`,
              version: `${String(p.value)}.0.0`,
              effective_from: toDate(p.from),
              effective_to: p.to === undefined ? undefined : toDate(p.to),
              rules: [numberRule(KEY, p.value)],
            }),
          ),
        });
        const expected = packs.find((p) => probe >= p.from && (p.to === undefined || probe < p.to));
        const at = toDate(probe);
        if (expected) {
          const resolved = registry.resolve(KEY, { jurisdiction: federal, at });
          expect(resolved.value).toEqual({ type: 'number', value: expected.value });
          // Pinning what was resolved always reproduces it.
          expect(registry.resolve(KEY, { jurisdiction: federal, at, pin: resolved.pack })).toEqual(
            resolved,
          );
        } else {
          expect(() => registry.resolve(KEY, { jurisdiction: federal, at })).toThrow(
            RuleNotFoundError,
          );
        }
      }),
      { numRuns: 200 },
    );
  });
});
