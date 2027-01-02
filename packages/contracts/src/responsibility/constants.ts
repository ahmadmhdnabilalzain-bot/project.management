/** What a row of the responsibility matrix answers (design responsibility-matrix.md §3). */
export const RESPONSIBILITY_KINDS = [
  'blocker_holder',
  'escalation_contact',
  'default_reviewer',
] as const;
export type ResponsibilityKind = (typeof RESPONSIBILITY_KINDS)[number];

export const RESPONSIBILITY_STATUSES = ['active', 'retired'] as const;
export type ResponsibilityStatus = (typeof RESPONSIBILITY_STATUSES)[number];
