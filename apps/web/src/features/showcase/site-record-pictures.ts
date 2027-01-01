/**
 * Which drawn picture belongs to which record. A picture names one floor, so it sits only on
 * records of that floor (`site-record-pictures.test.ts`).
 */
export const SITE_RECORD_PICTURES = {
  slabRebar: { file: 'site-slab-rebar', floor: 'L9', records: ['WIR-LH-167'] },
  blockworkWall: {
    file: 'site-blockwork-wall',
    floor: 'L7',
    records: ['WIR-LH-183', 'DSR-LH-0360'],
  },
  corridorServices: {
    file: 'site-corridor-services',
    floor: 'L7',
    records: ['WIR-LH-189', 'DSR-LH-0370'],
  },
  bathroomMembrane: { file: 'site-bathroom-membrane', floor: 'L9', records: ['DSR-LH-0367'] },
  windowFitted: { file: 'site-window-fitted', floor: 'L6', records: ['DSR-LH-0374'] },
  roofPlinths: { file: 'site-roof-plinths', floor: 'Roof', records: ['WIR-LH-210'] },
  riserPipes: { file: 'site-riser-pipes', floor: 'L7', records: ['WIR-LH-208'] },
  mockupBathroom: { file: 'site-mockup-bathroom', floor: 'L3', records: ['WIR-LH-185'] },
} as const;

export type SitePictureId = keyof typeof SITE_RECORD_PICTURES;

export const picturesOf = (record: string): SitePictureId[] =>
  (Object.keys(SITE_RECORD_PICTURES) as SitePictureId[]).filter((id) =>
    (SITE_RECORD_PICTURES[id].records as readonly string[]).includes(record),
  );
