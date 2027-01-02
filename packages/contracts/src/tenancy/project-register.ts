/** Setting a project up (P-INSTALL). Company routes of the host: see `project-setup.resource.ts`. */
import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import {
  abacConditionsSchema,
  inviteParticipantSchema,
  PARTICIPANT_STATUSES,
  roleKeySchema,
} from './index.js';
import { PARTY_TYPES } from './party-catalogue.js';
import { HOST_PARTY_TYPES } from './register-values.js';

const NAME_MAX_LENGTH = 200;
const MAX_ROLES_AT_SEATING = 10;

export const registerProjectIdSchema = z.uuid();
export const participantIdParamSchema = z.uuid();
export const projectMemberIdParamSchema = z.uuid();
export const roleKeyParamSchema = roleKeySchema;

export const createProjectSchema = z.strictObject({
  name: z.string().trim().min(1).max(NAME_MAX_LENGTH),
  /** Printed in record numbers, and one per installation. */
  code: z
    .string()
    .trim()
    .regex(/^[A-Z0-9]{2,16}$/, 'Use 2 to 16 capital letters and digits.'),
  /** What the host company is on this project, when it can be more than one thing. */
  hostPartyType: z.enum(HOST_PARTY_TYPES).optional(),
});
export type CreateProject = z.infer<typeof createProjectSchema>;

/** The project of the path, never of the body. */
export const appointCompanySchema = z
  .strictObject({
    organisationId: z.uuid(),
    partyType: z.enum(PARTY_TYPES),
    specialism: z.string().nullable().optional(),
    authorityKind: z.string().nullable().optional(),
    contractReference: z.string().trim().min(1).max(NAME_MAX_LENGTH).nullable().optional(),
    shortCode: z.string().optional(),
  })
  .superRefine((value, context) => {
    // The rules of an appointment live in one place; the project id is not the body's to give.
    const checked = inviteParticipantSchema.safeParse({
      ...value,
      projectId: value.organisationId,
    });
    for (const issue of checked.error?.issues ?? []) {
      context.addIssue({ code: 'custom', path: issue.path, message: issue.message });
    }
  });
export type AppointCompany = z.infer<typeof appointCompanySchema>;

export const assignSeatRoleSchema = z.strictObject({
  roleKey: roleKeySchema,
  /** Required by a role that is limited by discipline or location. */
  abacConditions: abacConditionsSchema.default({}),
});
export type AssignSeatRole = z.infer<typeof assignSeatRoleSchema>;

export const seatPersonSchema = z.strictObject({
  userId: z.uuid(),
  roles: z
    .array(assignSeatRoleSchema)
    .min(1)
    .max(MAX_ROLES_AT_SEATING)
    .refine(
      (roles) => new Set(roles.map((role) => role.roleKey)).size === roles.length,
      'Name each role once.',
    ),
});
export type SeatCompany = z.infer<typeof seatPersonSchema>;

export const assignableRolesQuerySchema = z.strictObject({
  /** The member of the company the role would be for. */
  userId: z.uuid(),
});
export type AssignableRolesQuery = z.infer<typeof assignableRolesQuerySchema>;

export const assignableRolesSchema = z.object({
  data: z.array(
    z.object({
      roleKey: z.string(),
      /** The role is limited by discipline, or by location: say which, or `all`. */
      needsDisciplines: z.boolean(),
      needsLocations: z.boolean(),
    }),
  ),
});
export type AssignableRoles = z.infer<typeof assignableRolesSchema>;

export const projectSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  code: z.string().nullable(),
  stage: z.string(),
});
export type Project = z.infer<typeof projectSchema>;

export const participationSchema = z.object({
  participantId: z.uuid(),
  organisationId: z.uuid(),
  organisationName: z.string(),
  organisationNameAr: z.string().nullable(),
  partyType: z.enum(PARTY_TYPES),
  status: z.enum(PARTICIPANT_STATUSES),
  isHost: z.boolean(),
  shortCode: z.string(),
  /**
   * What an `invited` appointment waits for: the company's administrator to sign in, or the
   * host's administrator to activate it. Null when nothing is waiting.
   */
  waitingFor: z.enum(['acceptance', 'activation']).nullable(),
  /** Why the host last suspended the company or took it back. Null when it never did. */
  statusReason: z.string().nullable(),
});
export type Participation = z.infer<typeof participationSchema>;

export const STATUS_REASON_MAX = 500;
export const participantStandingSchema = z.strictObject({
  reason: z.string().trim().min(1).max(STATUS_REASON_MAX),
});
export type ParticipantStanding = z.infer<typeof participantStandingSchema>;

export const seatSchema = z.object({
  projectMemberId: z.uuid(),
  userId: z.uuid(),
  displayName: z.string(),
  roles: z.array(z.string()),
});
export type Seat = z.infer<typeof seatSchema>;

const page = z.object({ limit: z.number().int(), nextCursor: z.string().nullable() });
export const projectListSchema = z.object({ data: z.array(projectSchema), page });
export type ProjectList = z.infer<typeof projectListSchema>;
export const participationListSchema = z.object({ data: z.array(participationSchema), page });
export type ParticipationList = z.infer<typeof participationListSchema>;
/** A seat as listed, with what the caller may do to it. */
export const listedSeatSchema = seatSchema.extend({
  mayGiveRole: z.boolean(),
  removableRoles: z.array(z.string()),
  mayUnseat: z.boolean(),
});
export type ListedSeat = z.infer<typeof listedSeatSchema>;
export const seatListSchema = z.object({ data: z.array(listedSeatSchema), page });
export type SeatList = z.infer<typeof seatListSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const tags = ['project-register'] as const;
const common = {
  400: problem('The request is invalid.'),
  401: problem('Authentication is required.'),
  403: problem('Not yours to do, or the role would be your own.'),
  404: problem('No such project, participant or member.'),
};
const REGISTER = '/v1/project-register';
const PARTICIPANTS = `${REGISTER}/{projectId}/participants`;
const MEMBERS = `${PARTICIPANTS}/{participantId}/members`;
const ROLES = `${REGISTER}/{projectId}/members/{projectMemberId}/roles`;

export const listRegisteredProjectsRoute = defineRoute({
  operationId: 'listRegisteredProjects',
  method: 'get',
  path: REGISTER,
  summary: 'Every project of the installation, for the host administrator and auditor.',
  tags,
  responses: { 200: { description: 'One page.', schema: projectListSchema }, ...common },
});

export const createProjectRoute = defineRoute({
  operationId: 'createProject',
  method: 'post',
  path: REGISTER,
  summary: 'Create a project, hosted by the host company (Idempotency-Key).',
  tags,
  responses: {
    201: { description: 'The project.', schema: projectSchema },
    409: problem('Another project has this code.'),
    422: problem('The host company cannot host as this party type.'),
    ...common,
  },
});

export const listParticipationsRoute = defineRoute({
  operationId: 'listProjectParticipants',
  method: 'get',
  path: PARTICIPANTS,
  summary: 'The companies on a project.',
  tags,
  responses: { 200: { description: 'One page.', schema: participationListSchema }, ...common },
});

export const appointCompanyRoute = defineRoute({
  operationId: 'appointCompany',
  method: 'post',
  path: PARTICIPANTS,
  summary: 'Appoint a company to a project (Idempotency-Key).',
  tags,
  responses: {
    201: { description: 'The appointment.', schema: participationSchema },
    409: problem('The company already takes part in this way, or the short code is taken.'),
    422: problem('The company is not of this party type, or is unknown.'),
    ...common,
  },
});

export const activateParticipantRoute = defineRoute({
  operationId: 'activateParticipant',
  method: 'post',
  path: `${PARTICIPANTS}/{participantId}/activation`,
  summary: 'Bring an appointment into force once the company has accepted (Idempotency-Key).',
  tags,
  responses: {
    201: { description: 'The appointment, now active.', schema: participationSchema },
    409: problem("The company's administrator has not signed in, or the state does not allow it."),
    ...common,
  },
});

export const suspendParticipantRoute = defineRoute({
  operationId: 'suspendParticipant',
  method: 'post',
  path: `${PARTICIPANTS}/{participantId}/suspension`,
  summary: 'Suspend a company on the project: it reads and changes nothing (Idempotency-Key).',
  tags,
  request: { body: participantStandingSchema },
  responses: {
    201: { description: 'The appointment, now suspended.', schema: participationSchema },
    409: problem('Not active, the host company, or the last client company of the project.'),
    ...common,
  },
});

export const reinstateParticipantRoute = defineRoute({
  operationId: 'reinstateParticipant',
  method: 'post',
  path: `${PARTICIPANTS}/{participantId}/reinstatement`,
  summary: 'Take a suspended company back (Idempotency-Key).',
  tags,
  request: { body: participantStandingSchema },
  responses: {
    201: { description: 'The appointment, active again.', schema: participationSchema },
    409: problem('The company is not suspended.'),
    ...common,
  },
});

export const listSeatsRoute = defineRoute({
  operationId: 'listProjectSeats',
  method: 'get',
  path: MEMBERS,
  summary: 'The people of one company on a project, with their roles.',
  tags,
  responses: { 200: { description: 'One page.', schema: seatListSchema }, ...common },
});

export const listAssignableRolesRoute = defineRoute({
  operationId: 'listAssignableRoles',
  method: 'get',
  path: `${PARTICIPANTS}/{participantId}/assignable-roles`,
  summary: 'The roles the caller may give this member on this appointment.',
  tags,
  responses: { 200: { description: 'The roles.', schema: assignableRolesSchema }, ...common },
});

export const seatPersonRoute = defineRoute({
  operationId: 'seatPerson',
  method: 'post',
  path: MEMBERS,
  summary: 'Seat a person of the company on the project with roles (Idempotency-Key).',
  tags,
  responses: {
    201: { description: 'The seat.', schema: seatSchema },
    409: problem('Already seated, or the company is not active on the project.'),
    422: problem('Unknown role, a role the company cannot hold, or not a member of the company.'),
    ...common,
  },
});

export const assignProjectRoleRoute = defineRoute({
  operationId: 'assignProjectRole',
  method: 'post',
  path: ROLES,
  summary: 'Give a seated person a role (Idempotency-Key).',
  tags,
  responses: {
    201: { description: 'The seat.', schema: seatSchema },
    409: problem('The person already holds the role, or the company is not active.'),
    422: problem('Unknown role, or a role the company cannot hold.'),
    ...common,
  },
});

export const removeSeatRoute = defineRoute({
  operationId: 'removeProjectSeat',
  method: 'delete',
  path: `${REGISTER}/{projectId}/members/{projectMemberId}`,
  summary: 'Take a person off a project.',
  tags,
  responses: {
    200: { description: 'Removed.', schema: z.object({ projectMemberId: z.uuid() }) },
    409: problem('The person alone can act on an open review step.'),
    ...common,
  },
});

export const removeProjectRoleRoute = defineRoute({
  operationId: 'removeProjectRole',
  method: 'delete',
  path: `${ROLES}/{roleKey}`,
  summary: 'Take a role from a seated person.',
  tags,
  responses: {
    200: { description: 'Removed.', schema: z.object({ roleKey: z.string() }) },
    ...common,
  },
});

export const PROJECT_SETUP_ROUTES = [
  listRegisteredProjectsRoute,
  createProjectRoute,
  listParticipationsRoute,
  appointCompanyRoute,
  activateParticipantRoute,
  suspendParticipantRoute,
  reinstateParticipantRoute,
  listSeatsRoute,
  listAssignableRolesRoute,
  seatPersonRoute,
  assignProjectRoleRoute,
  removeProjectRoleRoute,
  removeSeatRoute,
] as const;
