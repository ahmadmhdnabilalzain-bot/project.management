import type { SubmittalKind } from './domain/submittal-requirements.js';

/** How far the seed takes a submittal. */
export type DemoSubmittalTarget = 'contractor_check' | 'in_review' | 'A' | 'B' | 'C' | 'D';

export interface DemoSubmittal {
  /** The record's id in the seed file. The register gives its own number when the seed runs. */
  readonly key: string;
  readonly kind: SubmittalKind;
  readonly titleEn: string;
  readonly disciplineCode: string;
  /** Demo company reference of who does the work, when not the main contractor itself. */
  readonly subcontractorCompany: string | null;
  readonly target: DemoSubmittalTarget;
  /** The reviewer's note. Codes C and D cannot be recorded without one. */
  readonly comment?: string;
}

const submittal = (
  key: string,
  kind: SubmittalKind,
  titleEn: string,
  disciplineCode: string,
  subcontractorCompany: string | null,
  target: DemoSubmittalTarget,
  comment?: string,
): DemoSubmittal => ({
  key,
  kind,
  titleEn,
  disciplineCode,
  subcontractorCompany,
  target,
  ...(comment === undefined ? {} : { comment }),
});

/**
 * The submittals of docs/design/demo-seed/03 whose state the module can produce today; a test
 * compares the two and names the ones left out.
 */
export const DEMO_SUBMITTALS: readonly DemoSubmittal[] = [
  submittal(
    'sub-002',
    'mas',
    'Fire-rated cable trays',
    'MEP',
    'dom-amberfield-boards',
    'contractor_check',
  ),
  submittal(
    'sub-003',
    'shop_drawing',
    'Ceiling grid layout, L5 and L6',
    'ARC',
    'dom-meadowlark-ceilings',
    'contractor_check',
  ),
  submittal(
    'sub-005',
    'mas',
    'Chilled water pipe insulation',
    'MEP',
    'dom-quillon-hvac',
    'in_review',
  ),
  submittal('sub-006', 'mas', 'Apartment door hardware', 'ARC', null, 'A'),
  submittal(
    'sub-007',
    'mas',
    'CCTV cameras and network video recorder',
    'MEP',
    'nsc-sentinel-vision',
    'B',
    'Confirm the camera mounting height against ARC-RCP-210 revision D, and send the ceiling void clearance and power supply details for the L7 to L9 corridors.',
  ),
  submittal(
    'sub-010',
    'shop_drawing',
    'Roof plant plinth and parapet reinforcement',
    'STR',
    null,
    'C',
    'Lap lengths do not match the structural notes.',
  ),
  submittal(
    'sub-011',
    'mas',
    'Alternative waterproofing membrane',
    'ARC',
    null,
    'D',
    'The alternative is not equal to the specified membrane.',
  ),
  submittal('sub-012', 'mas', 'Reinforcement steel, grade and origin', 'STR', null, 'A'),
  submittal('sub-013', 'mas', 'Apartment door frames, steel', 'ARC', null, 'A'),
  submittal('sub-014', 'mas', 'Chilled water pipe DN100', 'MEP', 'mep-palmcool', 'A'),
  submittal(
    'sub-015',
    'mas',
    'Acoustic ceiling tiles',
    'ARC',
    'dom-meadowlark-ceilings',
    'in_review',
  ),
  submittal(
    'sub-016',
    'shop_drawing',
    'Level 5 toilet core, shop drawing',
    'ARC',
    null,
    'in_review',
  ),
];
