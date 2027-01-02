import { describe, expect, it } from 'vitest';
import { type Attestation, measure, type MeterInputs, type Weights } from './meter.js';

const WEIGHTS: Weights = { authority: 3000, package: 4000, quality: 3000 };

const counted = (met: number, total: number) => ({ met, total });

function inputs(over: Partial<MeterInputs> = {}): MeterInputs {
  return {
    authority: { ...counted(9, 12), verified: true },
    package: { ...counted(30, 40), waived: 0 },
    quality: { kept: true, ...counted(54, 60) },
    attested: new Set<Attestation>(),
    ...over,
  };
}

describe('the readiness meter', () => {
  it('weighs the three components (design example 1)', () => {
    const meter = measure(inputs(), WEIGHTS);

    expect(meter).toMatchObject({ readinessBp: 7950, blockingCount: 19, state: 'in_progress' });
    expect(meter.warnings).toEqual([]);
  });

  it('leaves out quality when nothing is recorded, and says so (design example 2)', () => {
    const meter = measure(
      inputs({
        authority: { ...counted(6, 8), verified: true },
        package: { ...counted(10, 20), waived: 0 },
        quality: { kept: true, ...counted(0, 0) },
      }),
      WEIGHTS,
    );

    expect(meter).toMatchObject({ readinessBp: 6071, warnings: ['quality_not_started'] });
    expect(meter.components.quality).toMatchObject({ applicable: false });
  });

  it('never reads an empty project as ready, until a person attests what is missing', () => {
    const empty = inputs({
      authority: { ...counted(0, 0), verified: false },
      package: { ...counted(0, 0), waived: 0 },
      quality: { kept: false },
    });

    expect(measure(empty, WEIGHTS)).toMatchObject({
      readinessBp: 0,
      blockingCount: 3,
      state: 'not_started',
      warnings: ['authority_outputs_unverified', 'package_empty', 'quality_records_unkept'],
    });

    const attested = new Set<Attestation>([
      'authority_outputs',
      'package_not_required',
      'quality_records',
    ]);
    expect(measure({ ...empty, attested }, WEIGHTS)).toMatchObject({
      readinessBp: 10_000,
      blockingCount: 0,
      state: 'ready',
      warnings: [
        'authority_outputs_attested',
        'package_not_required_declared',
        'quality_records_attested',
      ],
    });
  });

  it('adds one unit while the authority list is not verified', () => {
    const meter = measure(inputs({ authority: { ...counted(12, 12), verified: false } }), WEIGHTS);

    expect(meter.components.authority).toEqual({ applicable: true, met: 12, total: 13 });
  });

  it('says how much of a complete package was waived', () => {
    const meter = measure(inputs({ package: { ...counted(12, 12), waived: 12 } }), WEIGHTS);

    expect(meter).toMatchObject({ waivedUnits: 12, warnings: ['package_all_waived'] });
  });

  it('never shows 100% while something blocks, even in a component that weighs nothing', () => {
    const meter = measure(
      inputs({
        authority: { ...counted(1, 1), verified: true },
        package: { ...counted(0, 1), waived: 0 },
        quality: { kept: true, ...counted(1, 1) },
      }),
      { authority: 5000, package: 0, quality: 5000 },
    );

    expect(meter).toMatchObject({ readinessBp: 9999, blockingCount: 1 });
  });

  it('still answers when every applicable component weighs nothing', () => {
    const nothingWeighs = { authority: 0, package: 0, quality: 10_000 };
    const quality = { kept: true, ...counted(0, 0) } as const;

    expect(measure(inputs({ quality }), nothingWeighs).readinessBp).toBe(0);
    const done = inputs({
      quality,
      authority: { ...counted(1, 1), verified: true },
      package: { ...counted(1, 1), waived: 0 },
    });
    expect(measure(done, nothingWeighs).readinessBp).toBe(10_000);
  });

  it('is 100% exactly when nothing blocks, and never rounds up (10,000 generated cases)', () => {
    let seed = 7;
    const next = (bound: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % bound;
    };
    for (let run = 0; run < 10_000; run += 1) {
      const part = () => {
        const total = 1 + next(5000);
        return counted(next(4) === 0 ? total - next(2) : next(total + 1), total);
      };
      const first = next(10_001);
      const second = next(10_001 - first);
      const weights = { authority: first, package: second, quality: 10_000 - first - second };
      const given = inputs({
        authority: { ...part(), verified: true },
        package: { ...part(), waived: 0 },
        quality: { kept: true, ...part() },
      });

      const meter = measure(given, weights);

      expect(meter.readinessBp === 10_000).toBe(meter.blockingCount === 0);
      // An independent check: never above the exact ratio, worked out in one fraction.
      const units = [given.authority, given.package, given.quality as ReturnType<typeof part>];
      const shares = [weights.authority, weights.package, weights.quality];
      const denominator = units.reduce((all, unit) => all * BigInt(unit.total), 1n);
      const numerator = units.reduce(
        (sum, unit, index) =>
          sum + (BigInt(shares[index] ?? 0) * BigInt(unit.met) * denominator) / BigInt(unit.total),
        0n,
      );
      expect(BigInt(meter.readinessBp) * denominator).toBeLessThanOrEqual(numerator);
    }
  });
});
