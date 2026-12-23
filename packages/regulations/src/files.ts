import type { EmirateCode } from '@pm/rules';

export type Jurisdiction = EmirateCode | 'federal';

export interface ReferenceFile {
  readonly name: string;
  readonly jurisdiction: Jurisdiction;
}

/** The files of `docs/product/source/regulations/` that hold rules. The letters hold none. */
export const REFERENCE_FILES: readonly ReferenceFile[] = [
  { name: 'uae-1-abu-dhabi.md', jurisdiction: 'abu_dhabi' },
  { name: 'uae-2-dubai.md', jurisdiction: 'dubai' },
  { name: 'uae-3-sharjah.md', jurisdiction: 'sharjah' },
  { name: 'uae-4-ajman.md', jurisdiction: 'ajman' },
  { name: 'uae-5-umm-al-quwain.md', jurisdiction: 'umm_al_quwain' },
  { name: 'uae-6-ras-al-khaimah.md', jurisdiction: 'ras_al_khaimah' },
  { name: 'uae-7-fujairah.md', jurisdiction: 'fujairah' },
  { name: 'uae-federal-law-and-fire-code.md', jurisdiction: 'federal' },
];

const range = (from: number, to: number): string[] =>
  Array.from(
    { length: to - from + 1 },
    (_, at) => `FED-FIRE-${String(from + at).padStart(3, '0')}`,
  );

/**
 * Entries written in the federal part that hold for one emirate only, by their own title or
 * heading. They are filed under that emirate.
 */
export const ONE_EMIRATE_ONLY: ReadonlyMap<string, EmirateCode> = new Map<string, EmirateCode>([
  // "3.5 Official Dubai Civil Defence FAQ on the UAE code".
  ...range(60, 69).map((id): [string, EmirateCode] => [id, 'dubai']),
  // "Abu Dhabi only", "Abu Dhabi: smoke duct circular" and "ABU DHABI ONLY".
  ...['FED-FIRE-071', 'FED-FIRE-072', 'FED-FIRE-196'].map((id): [string, EmirateCode] => [
    id,
    'abu_dhabi',
  ]),
]);
