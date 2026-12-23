/** The roles that may answer a review, each with its words; any other is a reviewer. */
const NAMED = [
  'resident_engineer',
  'lead_consultant_design_manager',
  'consultant_hse_adviser',
  'developer_representative',
  'project_director',
] as const;
type NamedRole = (typeof NAMED)[number];

export const signerRoleKey = (roleKey: string): `submittals.role.${NamedRole | 'other'}` =>
  `submittals.role.${(NAMED as readonly string[]).includes(roleKey) ? (roleKey as NamedRole) : 'other'}`;
