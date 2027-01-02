/** The roles a company's administrator gives its own people, and the two routes that do it. */
import { z } from 'zod';
import { defineRoute } from '../route-contract.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { memberSchema } from './company-register.js';
import {
  PARTY_TYPE_CATALOGUE,
  partyClassOf,
  type PartyClass,
  type PartyType,
} from './party-catalogue.js';

/** The kinds of company each appointed role works in. A test holds this equal to the policy. */
export const APPOINTED_ROLE_CLASSES = {
  hr_officer: ['contractor', 'subcontractor'],
  timekeeper_hr: ['contractor'],
  finance_manager: ['contractor'],
  developer_finance: ['developer'],
  consultant_finance: ['consultant'],
  tax_officer: ['developer', 'contractor'],
  contractor_hr: ['contractor'],
  wps_submitter: ['contractor'],
} as const satisfies Record<string, readonly PartyClass[]>;

export type AppointedRole = keyof typeof APPOINTED_ROLE_CLASSES;
export const APPOINTED_ROLES = Object.keys(APPOINTED_ROLE_CLASSES) as [
  AppointedRole,
  ...AppointedRole[],
];

/**
 * The roles a company of these party types may give. Record-only parts sign nobody in, so they do
 * not count; every other part of the company must fit the role.
 */
export function appointableRoles(partyTypes: readonly PartyType[]): AppointedRole[] {
  const signingIn = partyTypes.filter((type) =>
    PARTY_TYPE_CATALOGUE[type].accessModes.some((mode) => mode !== 'record_only'),
  );
  if (signingIn.length === 0) return [];
  return APPOINTED_ROLES.filter((role) => {
    const classes: readonly PartyClass[] = APPOINTED_ROLE_CLASSES[role];
    return signingIn.every((type) => classes.includes(partyClassOf(type)));
  });
}

export const appointedRoleSchema = z.enum(APPOINTED_ROLES);
export const appointCompanyRoleSchema = z.strictObject({ roleKey: appointedRoleSchema });
export type AppointCompanyRole = z.infer<typeof appointCompanyRoleSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const tags = ['company-members'] as const;
const common = {
  401: problem('Authentication is required.'),
  403: problem(
    'The company is suspended and may only read or take a role away, or the member is the caller.',
  ),
  404: problem('Not your company, no such member, or not yours to administer.'),
};
const change = {
  400: problem('The request is invalid.'),
  409: problem('The member changed since it was read.'),
  428: problem('If-Match is missing.'),
  ...common,
};
const answer = memberSchema.omit({ signedIn: true });

export const appointRoleRoute = defineRoute({
  operationId: 'appointCompanyRole',
  method: 'post',
  path: '/v1/organisations/{organisationId}/members/{membershipId}/company-roles',
  summary: 'Give a member a staff role in the company (If-Match, Idempotency-Key).',
  tags,
  responses: {
    201: { description: 'The member with the role.', schema: answer },
    422: problem('The role does not fit the company, or the member is not active.'),
    ...change,
  },
});

export const removeRoleRoute = defineRoute({
  operationId: 'removeCompanyRole',
  method: 'delete',
  path: '/v1/organisations/{organisationId}/members/{membershipId}/company-roles/{roleKey}',
  summary: 'Take a staff role from a member (If-Match).',
  tags,
  responses: {
    200: { description: 'The member without the role.', schema: answer },
    ...change,
  },
});
