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
