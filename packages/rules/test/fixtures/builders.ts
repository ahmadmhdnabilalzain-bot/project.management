import {
  sealPack,
  type PackDraft,
  type PackManifest,
  type RuleEntry,
  type RuleSource,
} from '../../src/index.js';

/**
 * SYNTHETIC test data only. Every key starts with `example.`, every value is invented
 * (obviously fake on purpose) and no source is real. Nothing here encodes UAE law:
 * real values need professional review before they are verified (threat model D-13).
 */

export const unverifiedSource = (overrides: Partial<RuleSource> = {}): RuleSource => ({
  id: 'example-source',
  title: 'Example Regulation (synthetic, not real law)',
  issuer: 'Example Authority',
  url: 'https://example.invalid/regulation',
  retrieved_on: '2026-01-01',
  verified: false,
  ...overrides,
});

/** `verified: true` here only exercises the production guard. It says nothing about any law. */
export const syntheticVerifiedSource = (overrides: Partial<RuleSource> = {}): RuleSource =>
  unverifiedSource({
    verified: true,
    verified_by: 'test-suite (synthetic)',
    verified_on: '2026-01-02',
    ...overrides,
  });

export const numberRule = (
  key: string,
  value: number,
  overrides: Partial<RuleEntry> = {},
): RuleEntry => ({
  key,
  value: { type: 'number', value },
  kind: 'statutory',
  source: 'example-source',
  ...overrides,
});

export function draftPack(overrides: Partial<PackDraft> = {}): PackDraft {
  return {
    pack_id: 'example-federal',
    title: 'Example federal pack (synthetic)',
    jurisdiction: { level: 'federal' },
    version: '1.0.0',
    effective_from: '2026-01-01',
    effective_to: '2027-01-01',
    sources: [unverifiedSource()],
    rules: [numberRule('example.overtime.multiplier', 1.25)],
    ...overrides,
  };
}

export const seal = (overrides: Partial<PackDraft> = {}): PackManifest =>
  sealPack(draftPack(overrides));

/** Federal 2026 (half-open: its last effective day is 2026-12-31) and its successor 2027. */
export const federal2026 = (): PackManifest =>
  seal({
    rules: [
      numberRule('example.overtime.multiplier', 1.25),
      { ...numberRule('example.vat.rate', 0), value: { type: 'percentage_bp', basis_points: 999 } },
      {
        ...numberRule('example.break.window', 0),
        value: { type: 'parameters', value: { start: '12:00', end: '15:00' } },
      },
    ],
  });

export const federal2027 = (): PackManifest =>
  seal({
    version: '2.0.0',
    effective_from: '2027-01-01',
    effective_to: undefined,
    rules: [numberRule('example.overtime.multiplier', 1.5)],
  });

/** An emirate pack that overrides one federal key for part of 2026. */
export const dubaiSummer = (): PackManifest =>
  seal({
    pack_id: 'example-dubai',
    jurisdiction: { level: 'emirate', emirate: 'dubai' },
    effective_from: '2026-06-01',
    effective_to: '2026-09-16',
    rules: [
      {
        ...numberRule('example.break.window', 0),
        value: { type: 'parameters', value: { start: '12:30', end: '15:30' } },
      },
    ],
  });

/** A free-zone pack inside Dubai that overrides the same key for July 2026. */
export const exampleZoneJuly = (): PackManifest =>
  seal({
    pack_id: 'example-zone',
    jurisdiction: { level: 'free_zone', code: 'example_zone', emirate: 'dubai' },
    effective_from: '2026-07-01',
    effective_to: '2026-08-01',
    rules: [
      {
        ...numberRule('example.break.window', 0),
        value: { type: 'parameters', value: { start: '13:00', end: '16:00' } },
      },
    ],
  });
