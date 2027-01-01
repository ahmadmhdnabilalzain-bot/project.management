import { describe, expect, it } from 'vitest';
import { type Attestation, measure, type MeterInputs } from '../../domain/meter.js';
import { firstRefusal, type GateInputs } from './gate.js';

const WEIGHTS = { authority: 3000, package: 4000, quality: 3000 };

const gate = (over: Partial<GateInputs> = {}): GateInputs => ({
  authority: { met: 2, total: 2, verified: true },
  package: { met: 3, total: 3, waived: 0 },
  quality: { kept: true, holdPoints: { met: 1, total: 1 }, criticalSnags: { met: 1, total: 1 } },
  attested: new Set<Attestation>(),
  openItems: [],
  ...over,
});

describe('what refuses the taking over (design 5.4)', () => {
  it('lets a complete project through', () => {
    expect(firstRefusal(gate())).toBeNull();
  });

  it('answers with the first failing check, in the fixed order', () => {
    const everything = gate({
      quality: {
        kept: true,
        holdPoints: { met: 0, total: 2 },
        criticalSnags: { met: 1, total: 4 },
      },
      package: { met: 1, total: 3, waived: 0 },
      openItems: [{ ref: 'CLO-1', status: 'draft' }],
      authority: { met: 0, total: 1, verified: true },
    });

    expect(firstRefusal(everything)).toEqual({
      code: 'HOLD_POINTS_UNRELEASED',
      params: { unreleasedCount: 2 },
    });
    const released = {
      ...everything,
      quality: { ...everything.quality, holdPoints: { met: 2, total: 2 } },
    };
    expect(firstRefusal(released as GateInputs)).toEqual({
      code: 'CRITICAL_SNAGS_OPEN',
      params: { openCount: 3 },
    });
  });

  it('refuses while nobody recorded or attested the quality records', () => {
    const unkept = gate({ quality: { kept: false } });

    expect(firstRefusal(unkept)).toEqual({ code: 'QUALITY_RECORDS_UNATTESTED', params: {} });
    expect(firstRefusal({ ...unkept, attested: new Set(['quality_records']) })).toBeNull();
  });

  it('tells an empty package from an unfinished one, naming at most twenty items', () => {
    const empty = gate({ package: { met: 0, total: 0, waived: 0 } });
    const open = Array.from({ length: 25 }, (_, n) => ({
      ref: `CLO-${String(n)}`,
      status: 'draft',
    }));

    expect(firstRefusal(empty)).toEqual({ code: 'CLOSEOUT_CHECKLIST_EMPTY', params: {} });
    expect(firstRefusal({ ...empty, attested: new Set(['package_not_required']) })).toBeNull();
    const refusal = firstRefusal(
      gate({ package: { met: 0, total: 25, waived: 0 }, openItems: open }),
    );
    expect(refusal).toMatchObject({ code: 'CLOSEOUT_ITEMS_OPEN', params: { openCount: 25 } });
    expect(refusal?.params['items']).toHaveLength(20);
  });

  it('asks for the authority outputs, then for their verification or an attestation', () => {
    const missing = gate({ authority: { met: 1, total: 2, verified: false } });
    const unverified = gate({ authority: { met: 2, total: 2, verified: false } });

    expect(firstRefusal(missing)?.code).toBe('MANDATORY_APPROVAL_MISSING');
    expect(firstRefusal(unverified)).toEqual({
      code: 'AUTHORITY_OUTPUTS_UNVERIFIED',
      params: {},
    });
    expect(firstRefusal({ ...unverified, attested: new Set(['authority_outputs']) })).toBeNull();
  });

  it('passes exactly when the meter blocks nothing', () => {
    const counts = [
      [0, 0],
      [0, 1],
      [1, 1],
    ] as const;
    const attestations: Attestation[] = [
      'authority_outputs',
      'package_not_required',
      'quality_records',
    ];
    for (const [aMet, aTotal] of counts) {
      for (const [pMet, pTotal] of counts) {
        for (const verified of [true, false]) {
          for (let mask = 0; mask < 8; mask += 1) {
            const attested = new Set(attestations.filter((_, bit) => (mask & (1 << bit)) !== 0));
            const inputs: MeterInputs = {
              authority: { met: aMet, total: aTotal, verified },
              package: { met: pMet, total: pTotal, waived: 0 },
              quality: { kept: false },
              attested,
            };
            const passes =
              firstRefusal({
                ...inputs,
                quality: { kept: false },
                openItems: [],
              }) === null;
            expect(passes, JSON.stringify([inputs, mask])).toBe(
              measure(inputs, WEIGHTS).blockingCount === 0,
            );
          }
        }
      }
    }
  });
});
