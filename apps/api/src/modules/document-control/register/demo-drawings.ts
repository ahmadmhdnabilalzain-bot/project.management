import type { DrawingType } from '@pm/contracts';

export interface DemoDrawing {
  /** The sheet's number in the seed file. The register gives its own when the seed runs. */
  readonly number: string;
  /** Demo company reference. */
  readonly ownerCompany: string;
  readonly titleEn: string;
  readonly disciplineCode: string;
  readonly drawingType: DrawingType;
  /** Oldest first. A published revision replaces the published one before it. */
  readonly revisions: readonly ('shared' | 'published')[];
}

/** The drawings of docs/design/demo-seed/03; a test compares the two. */
export const DEMO_DRAWINGS: readonly DemoDrawing[] = [
  {
    number: 'ARC-GA-101',
    ownerCompany: 'lead-alder-finch',
    titleEn: 'General arrangement, typical floor L2 to L9',
    disciplineCode: 'ARC',
    drawingType: 'ifc',
    revisions: ['published'],
  },
  {
    number: 'ARC-RCP-210',
    ownerCompany: 'lead-alder-finch',
    titleEn: 'Reflected ceiling plan L7 to L9',
    disciplineCode: 'ARC',
    drawingType: 'ifc',
    revisions: ['published', 'published'],
  },
  {
    number: 'STR-SL-301',
    ownerCompany: 'struct-ridgeline',
    titleEn: 'Podium slab reinforcement',
    disciplineCode: 'STR',
    drawingType: 'ifc',
    revisions: ['published'],
  },
  {
    number: 'STR-RF-501',
    ownerCompany: 'struct-ridgeline',
    titleEn: 'Roof level framing',
    disciplineCode: 'STR',
    drawingType: 'ifc',
    revisions: ['published'],
  },
  {
    number: 'ARC-LH-401',
    ownerCompany: 'lead-alder-finch',
    titleEn: 'Facade unit types and fixings',
    disciplineCode: 'ARC',
    drawingType: 'detailed_design',
    revisions: ['published'],
  },
  {
    number: 'MEP-HV-220',
    ownerCompany: 'mep-palmcool',
    titleEn: 'HVAC ceiling void coordination, L7',
    disciplineCode: 'MEP',
    drawingType: 'shop_drawing',
    revisions: ['shared'],
  },
  {
    number: 'ELV-CC-301',
    ownerCompany: 'nsc-sentinel-vision',
    titleEn: 'CCTV layout, L7 to L9 (shop drawing)',
    disciplineCode: 'ELV',
    drawingType: 'shop_drawing',
    revisions: ['shared'],
  },
  {
    number: 'ARC-SD-501',
    ownerCompany: 'gc-ironbark',
    titleEn: 'Level 5 toilet core, shop drawing',
    disciplineCode: 'ARC',
    drawingType: 'shop_drawing',
    revisions: ['shared'],
  },
];
