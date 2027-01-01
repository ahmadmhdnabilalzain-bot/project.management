/** The sections of the owner's brief that have records today, in print order (design 7.4). */
export const BRIEF_SECTION_IDS = [
  'progress',
  'delays_by_cause',
  'current_issues',
  'upcoming_inspections',
] as const;
export type BriefSectionId = (typeof BRIEF_SECTION_IDS)[number];

/** The dashboard widget each section is the printed form of. */
export const BRIEF_SECTION_WIDGETS: Readonly<Record<BriefSectionId, string>> = {
  progress: 'W03',
  delays_by_cause: 'W35',
  current_issues: 'W41',
  upcoming_inspections: 'W07',
};

/** The two allow-listed parameters of design 7.3. */
export const BRIEF_PARAMETERS = {
  topN: { min: 3, max: 10, default: 5 },
  lookAheadDays: { allowed: [7, 14, 30], default: 14 },
} as const;

/** `failed` is printed as failed and `empty` as "nothing recorded"; neither is left out. */
export const BRIEF_SECTION_STATUSES = ['ok', 'empty', 'failed'] as const;
export type BriefSectionStatus = (typeof BRIEF_SECTION_STATUSES)[number];
