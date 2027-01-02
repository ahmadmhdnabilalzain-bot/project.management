import { decide } from './decide.js';
import { partyOk } from './decision-rules.js';
import { ROLE_GRANTS, type RoleId } from './generated/role-grants.js';
import { ReasonCode } from './model.js';
import type { Decision, PartyType, Principal, ResourceContext } from './model.js';
import type { Permission } from './generated/catalogue.js';
import { heldAtCompany } from './held-permissions.js';

/** Held in a company and never on a project seat (RULINGS 15). */
export const COMPANY_ONLY_ROLE_IDS = [
  'tenant_admin',
  'read_only_auditor',
  'organisation_admin',
] as const satisfies readonly RoleId[];

/**
 * The jobs with a company's private staff papers (RULINGS 29). Held in the company for the papers,
 * which belong to no project. A project seat may hold one too, for that project's own work; the
 * seat never opens the papers. The company's administrator appoints and removes these.
 */
export const COMPANY_STAFF_ROLE_IDS = [
  'hr_officer',
  'timekeeper_hr',
] as const satisfies readonly RoleId[];
export type CompanyStaffRoleId = (typeof COMPANY_STAFF_ROLE_IDS)[number];

/**
 * The jobs with a company's own books, which belong to no project (company-accounts design §8).
 * Money roles. A project seat may hold one too; the seat never opens the books.
 */
export const COMPANY_FINANCE_ROLE_IDS = [
  'finance_manager',
  'developer_finance',
  'consultant_finance',
  'tax_officer',
] as const satisfies readonly RoleId[];
export type CompanyFinanceRoleId = (typeof COMPANY_FINANCE_ROLE_IDS)[number];

/**
 * The jobs with a company's own pay records, which belong to no project (payroll design §1). The
 * finance manager, above, approves them. A project seat may hold one too; the seat never opens them.
 */
export const COMPANY_PAYROLL_ROLE_IDS = [
  'contractor_hr',
  'wps_submitter',
] as const satisfies readonly RoleId[];
export type CompanyPayrollRoleId = (typeof COMPANY_PAYROLL_ROLE_IDS)[number];

/** What a company's administrator appoints and removes; they end with the membership. */
export const COMPANY_APPOINTED_ROLE_IDS = [
  ...COMPANY_STAFF_ROLE_IDS,
  ...COMPANY_FINANCE_ROLE_IDS,
  ...COMPANY_PAYROLL_ROLE_IDS,
] as const;
export type CompanyAppointedRoleId = (typeof COMPANY_APPOINTED_ROLE_IDS)[number];

/** The roles a person can hold in a company, outside any project. A closed list. */
export const COMPANY_ROLE_IDS = [...COMPANY_ONLY_ROLE_IDS, ...COMPANY_APPOINTED_ROLE_IDS] as const;
export type CompanyRoleId = (typeof COMPANY_ROLE_IDS)[number];

/** Held in the host company only. */
export const HOST_ONLY_COMPANY_ROLES = [
  'tenant_admin',
  'read_only_auditor',
] as const satisfies readonly CompanyRoleId[];

/** True for a key that is held in a company alone, and so is never a role of a project seat. */
export function isCompanyOnlyRole(key: string): key is (typeof COMPANY_ONLY_ROLE_IDS)[number] {
  return (COMPANY_ONLY_ROLE_IDS as readonly string[]).includes(key);
}

/**
 * Whether the role can work in a company of these party types. A company route asks every party
 * type, so a role that one of them refuses would be held and grant nothing.
 */
export function companyRoleFitsParty(
  roleId: CompanyRoleId,
  partyTypes: CompanySeat['partyTypes'],
): boolean {
  const role = ROLE_GRANTS[roleId];
  return (
    partyTypes.length > 0 &&
    partyTypes.every((type) =>
      partyOk(role, {
        userId: '',
        tenantId: '',
        orgId: '',
        partyType: type.class,
        partyTypeId: type.id,
        assignments: [],
      }),
    )
  );
}

/** The company register: all a host administrator does on another company's record. */
const COMPANY_REGISTER: readonly Permission[] = [
  'organisation:view',
  'organisation:create',
  'organisation:edit',
];

/**
 * Who may sign in to the installation: the host's administrator answers for that, in every
 * company. They invite a company's first administrator, see and end invitations, and take a
 * member out. Nothing here reads or changes another company's records.
 */
const ACCESS_ADMINISTRATION: readonly Permission[] = [
  'user:view',
  'user:invite',
  'user:suspend',
  'invitation:view',
  'invitation:revoke',
];

/** A person acting for one company, with no project. */
export interface CompanySeat {
  readonly userId: string;
  readonly tenantId: string;
  readonly orgId: string;
  /** The company is the one that owns this installation. */
  readonly hostTenant: boolean;
  /** The company's own party types that can sign in; record-only types are left out. */
  readonly partyTypes: readonly { readonly id: string; readonly class: PartyType }[];
  readonly roles: readonly CompanyRoleId[];
  /** Every appointment of a guest company is suspended: it reads and changes nothing. */
  readonly suspended?: boolean;
}

/** The role keys that count for this company: unknown keys and misplaced host roles are dropped. */
export function companyRolesFor(hostTenant: boolean, keys: readonly string[]): CompanyRoleId[] {
  const hostOnly: readonly string[] = HOST_ONLY_COMPANY_ROLES;
  return COMPANY_ROLE_IDS.filter(
    (role) => keys.includes(role) && (hostTenant || !hostOnly.includes(role)),
  );
}

/** One principal for each party type of the company: the policy judges one type at a time. */
export function companyPrincipals(seat: CompanySeat): Principal[] {
  const assignments = companyRolesFor(seat.hostTenant, seat.roles).map((roleId) => ({
    roleId,
    scope: { level: 'tenant' as const },
  }));
  return seat.partyTypes.map((type) => ({
    userId: seat.userId,
    tenantId: seat.tenantId,
    orgId: seat.orgId,
    partyType: type.class,
    partyTypeId: type.id,
    ...(seat.hostTenant ? { hostTenant: true } : {}),
    ...(seat.suspended === true ? { suspended: true } : {}),
    assignments,
  }));
}

/**
 * A company role reaches the chosen company's own records. The host's administrator also reaches
 * the register of companies and, in every company, the administration of who may sign in.
 */
function reaches(seat: CompanySeat, permission: Permission, resource: ResourceContext): boolean {
  if (resource.ownerOrgId === seat.orgId) return true;
  const roles = companyRolesFor(seat.hostTenant, seat.roles);
  if (!roles.includes('tenant_admin')) return false;
  return COMPANY_REGISTER.includes(permission) || ACCESS_ADMINISTRATION.includes(permission);
}

/**
 * Allowed only when it is allowed for every party type of the company; no type means no. A record
 * of a project is never the company's to decide: there the seat alone counts, so no role is held.
 * A record of another company, or of none, is refused outside the company register.
 */
export function decideCompany(
  seat: CompanySeat,
  permission: Permission,
  resource: ResourceContext,
): Decision {
  const ofProject = resource.projectId !== undefined;
  const decisions = companyPrincipals(ofProject ? { ...seat, roles: [] } : seat).map((principal) =>
    decide({ principal, permission, resource }),
  );
  const refused = decisions.find((decision) => decision.effect !== 'allow');
  const decision = refused ?? decisions[0];
  if (decision === undefined) {
    return { effect: 'deny', visibility: 'hidden', reason: ReasonCode.NoGrant, maskedFields: [] };
  }
  // The same 404 as a record that does not exist, whatever the policy would tell a seat.
  return ofProject || !reaches(seat, permission, resource)
    ? { ...decision, effect: 'deny', visibility: 'hidden', reason: ReasonCode.OutOfScope }
    : decision;
}

/** For showing or hiding company screens. Never an authorisation. */
export function heldCompanyPermissions(seat: CompanySeat): Permission[] {
  const [first = [], ...others] = companyPrincipals(seat).map(heldAtCompany);
  return first.filter((permission) => others.every((held) => held.includes(permission)));
}
