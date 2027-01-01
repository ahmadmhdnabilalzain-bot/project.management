import { ROLE_GRANTS, type RoleId } from './generated/role-grants.js';

/** Which of the two conditions a role cannot be given without (spec 01 §3.2, A3 and A4). */
export function roleConditions(roleId: RoleId): {
  needsDisciplines: boolean;
  needsLocations: boolean;
} {
  const { abac } = ROLE_GRANTS[roleId];
  return { needsDisciplines: abac.includes('A3'), needsLocations: abac.includes('A4') };
}
