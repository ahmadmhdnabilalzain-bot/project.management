import { z } from 'zod';
import type { RouteContract } from '../route-contract.js';
import { previewInvitationRoute, startInvitationRoute } from './invitation.js';
import { problem, redirect, route } from './route-helpers.js';

export * from './invitation.js';

/**
 * Browser session endpoints (ADR-0011 D1, D12). The API serves them under its
 * global prefix, so the public paths are `/api/auth/...`.
 */

/**
 * Where a failed login lands: `/login-failed?code=<one of these>`. A redirect
 * vocabulary, NOT Problem Details, so none of these is an entry of PROBLEM_CODES.
 * The web app renders only from a fixed message map keyed by these codes and
 * never reflects the identity provider's own error text (ADR-0011 D1).
 */
export const LOGIN_FAILED_CODES = [
  'LOGIN_TRANSACTION_INVALID',
  'STATE_MISMATCH',
  'IDP_ERROR',
  'TOKEN_EXCHANGE_FAILED',
  'ID_TOKEN_INVALID',
  'IDENTITY_NOT_LINKED',
  'INVITATION_INVALID',
  'STEP_UP_NOT_SATISFIED',
  'LOGIN_BUSY',
  'RATE_LIMITED',
  'SESSION_STORE_UNAVAILABLE',
  'LOGIN_FAILED',
] as const;
export const loginFailedCodeSchema = z.enum(LOGIN_FAILED_CODES);
export type LoginFailedCode = z.infer<typeof loginFailedCodeSchema>;

const timestamp = z.iso.datetime({ offset: true });

export const sessionOrganisationSchema = z.object({ organisationId: z.uuid(), name: z.string() });
export type SessionOrganisation = z.infer<typeof sessionOrganisationSchema>;

/** The answer to `GET /api/auth/session`. Never carries a token (ADR-0011 D1). */
export const sessionResponseSchema = z.discriminatedUnion('authenticated', [
  z.object({ authenticated: z.literal(false) }),
  z.object({
    authenticated: z.literal(true),
    user: z.object({
      identityId: z.uuid(),
      /** The tenant the session acts in; null until one is chosen (slice 2) or when the identity has none. */
      activeTenantId: z.uuid().nullable(),
      /** The identity's user row in the active tenant. */
      userId: z.uuid().nullable(),
      displayName: z.string().nullable(),
      locale: z.string().nullable(),
      /** The companies the user is an active member of. */
      organisations: z.array(sessionOrganisationSchema),
      /** The company the screens show: the only one, or the one chosen; null until then. */
      organisationId: z.uuid().nullable(),
      /**
       * What the roles held in that company permit, for showing screens. Empty without a chosen
       * company. A project permission comes from the project's own route, never from here.
       */
      companyPermissions: z.array(z.string()),
    }),
    idleExpiresAt: timestamp,
    absoluteExpiresAt: timestamp,
    acr: z.string(),
    authTime: timestamp,
  }),
]);
export type SessionResponse = z.infer<typeof sessionResponseSchema>;

export const chooseOrganisationBodySchema = z.strictObject({ organisationId: z.uuid() });

export const sessionProjectSchema = z.object({
  projectId: z.uuid(),
  name: z.string(),
  /** The short code used in record numbers; null for a project that has none yet. */
  code: z.string().nullable(),
  /** The party type of the caller's seat, from the party catalogue. */
  partyType: z.string(),
  suspended: z.boolean(),
});
export type SessionProject = z.infer<typeof sessionProjectSchema>;
/** The most seats one person can have listed. Beyond it the route fails instead of cutting. */
export const MAX_SESSION_PROJECTS = 500;

/** Ordered by project name, then project id. */
export const projectListResponseSchema = z.object({
  projects: z.array(sessionProjectSchema).max(MAX_SESSION_PROJECTS),
});
export type ProjectListResponse = z.infer<typeof projectListResponseSchema>;

/** `permissions` decide what the screens show. Every request is still authorised on its own. */
export const projectDetailSchema = sessionProjectSchema.extend({
  /** The company the person acts for on this project; a screen shows this one, not the choice. */
  organisationId: z.uuid(),
  permissions: z.array(z.string()),
});
export type ProjectDetail = z.infer<typeof projectDetailSchema>;

export const IDP_LOGOUT_OUTCOMES = ['ended', 'failed', 'already_ended'] as const;
export const logoutResponseSchema = z.object({
  idpLogout: z.enum(IDP_LOGOUT_OUTCOMES),
});
export type LogoutResponse = z.infer<typeof logoutResponseSchema>;

/** `sessionRef` is an opaque handle, usable only inside the same user's own session set. */
export const sessionDeviceSchema = z.object({
  sessionRef: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
  createdAt: timestamp,
  lastSeenAt: timestamp,
  deviceLabel: z.string(),
  current: z.boolean(),
});
export const sessionListResponseSchema = z.object({ sessions: z.array(sessionDeviceSchema) });
export type SessionListResponse = z.infer<typeof sessionListResponseSchema>;

export const revokeSessionsResponseSchema = z.object({ revoked: z.number().int().min(0) });
export type RevokeSessionsResponse = z.infer<typeof revokeSessionsResponseSchema>;

export const loginRoute = route({
  operationId: 'startLogin',
  method: 'get',
  path: '/auth/login',
  summary: 'Start the sign-in redirect to the identity provider',
  tags: ['auth'],
  responses: {
    302: redirect('Redirect to the identity provider. No session exists yet.'),
    429: problem('Too many login starts.'),
    503: problem('The session store is unavailable, or too many logins are pending.'),
  },
});

export const stepUpRoute = route({
  operationId: 'startStepUp',
  method: 'get',
  path: '/auth/step-up',
  summary: 'Authenticate again, to raise the session for a sensitive action',
  tags: ['auth'],
  responses: {
    302: redirect('Redirect to the identity provider. The session is unchanged until it returns.'),
    400: problem('The level asked is not one the service knows.'),
    401: problem('There is no live session to raise.'),
    429: problem('Too many step-up starts.'),
    503: problem('The session store is unavailable, or too many logins are pending.'),
  },
});

export const callbackRoute = route({
  operationId: 'finishLogin',
  method: 'get',
  path: '/auth/callback',
  summary: 'Complete sign-in and create the session cookie',
  tags: ['auth'],
  responses: {
    302: redirect('Redirect to the requested page, or to /login-failed?code=<code>.'),
  },
});

export const sessionRoute = route({
  operationId: 'getSession',
  method: 'get',
  path: '/auth/session',
  summary: 'Report the state of the caller session',
  tags: ['auth'],
  responses: {
    200: { description: 'Session state.', schema: sessionResponseSchema },
    401: problem('The session expired or was revoked.'),
    429: problem('Too many requests.'),
    503: problem('The session store is unavailable.'),
  },
});

export const logoutRoute = route({
  operationId: 'logout',
  method: 'post',
  path: '/auth/logout',
  summary: 'End the identity-provider session and destroy the local session',
  tags: ['auth'],
  responses: {
    200: { description: 'Signed out locally.', schema: logoutResponseSchema },
    403: problem('CSRF checks failed.'),
    429: problem('Too many requests.'),
    503: problem('The session store is unavailable.'),
  },
});

export const listSessionsRoute = route({
  operationId: 'listSessions',
  method: 'get',
  path: '/auth/sessions',
  summary: 'List the devices signed in as the caller',
  tags: ['auth'],
  responses: {
    200: { description: 'The caller sessions.', schema: sessionListResponseSchema },
    401: problem('Not signed in.'),
    429: problem('Too many requests.'),
    503: problem('The session store is unavailable.'),
  },
});

export const revokeSessionRoute = route({
  operationId: 'revokeSession',
  method: 'delete',
  path: '/auth/sessions/{sessionRef}',
  summary: 'Sign one other device out',
  tags: ['auth'],
  responses: {
    200: { description: 'Revoked.', schema: revokeSessionsResponseSchema },
    401: problem('Not signed in, or a recent authentication is required.'),
    403: problem('CSRF checks failed.'),
    404: problem('No such session for this user.'),
    429: problem('Too many requests.'),
    503: problem('The session store is unavailable.'),
  },
});

export const revokeOtherSessionsRoute = route({
  operationId: 'revokeOtherSessions',
  method: 'delete',
  path: '/auth/sessions',
  summary: 'Sign every other device out',
  tags: ['auth'],
  responses: {
    200: { description: 'Revoked.', schema: revokeSessionsResponseSchema },
    401: problem('Not signed in, or a recent authentication is required.'),
    403: problem('CSRF checks failed.'),
    429: problem('Too many requests.'),
    503: problem('The session store is unavailable.'),
  },
});

export const listProjectsRoute = route({
  operationId: 'listSessionProjects',
  method: 'get',
  path: '/auth/projects',
  summary: 'List the projects the caller has a seat on, for the chosen company',
  tags: ['auth'],
  responses: {
    200: { description: 'The caller projects.', schema: projectListResponseSchema },
    401: problem('Not signed in.'),
    429: problem('Too many requests.'),
    503: problem('The service is unavailable.'),
  },
});

export const getProjectRoute = route({
  operationId: 'getSessionProject',
  method: 'get',
  path: '/auth/projects/{projectId}',
  summary: 'The caller seat on one project, with its permissions',
  tags: ['auth'],
  responses: {
    200: { description: 'The seat.', schema: projectDetailSchema },
    401: problem('Not signed in.'),
    404: problem('No project here for this user.'),
    429: problem('Too many requests.'),
    503: problem('The service is unavailable.'),
  },
});

/**
 * A request written by one person and sent later names them, as `userId:organisationId`. Under the
 * session of anybody else it is refused (`409 ACTING_AS_CHANGED`) and nothing is done. It only
 * ever narrows: a request without it is judged as before.
 */
export const ACTING_AS_HEADER = 'X-PM-Acting-As';

export const draftKeyResponseSchema = z.object({
  /** Whose key it is: the person and the company. Kept beside a draft, never with the key. */
  owner: z.string(),
  /** 32 bytes, base64. Held in the page's memory only (docs/design/offline-drafts.md). */
  key: z.string(),
});
export type DraftKeyResponse = z.infer<typeof draftKeyResponseSchema>;

export const draftKeyRoute = route({
  operationId: 'getDraftKey',
  method: 'get',
  path: '/auth/draft-key',
  summary: 'The key that seals the drafts this person keeps on a device',
  tags: ['auth'],
  responses: {
    200: { description: 'The key.', schema: draftKeyResponseSchema },
    401: problem('Not signed in.'),
    404: problem('No company is chosen.'),
    429: problem('Too many requests.'),
    503: problem('The service is unavailable.'),
  },
});

export const chooseOrganisationRoute = route({
  operationId: 'chooseSessionOrganisation',
  method: 'post',
  path: '/auth/organisation',
  summary: 'Choose which of the caller companies the screens show',
  tags: ['auth'],
  request: { body: chooseOrganisationBodySchema },
  responses: {
    200: { description: 'Chosen.', schema: chooseOrganisationBodySchema },
    400: problem('The body is not valid.'),
    401: problem('Not signed in.'),
    403: problem('CSRF checks failed.'),
    404: problem('Not one of the caller companies.'),
    429: problem('Too many requests.'),
    503: problem('The service is unavailable.'),
  },
});

export const backchannelLogoutRoute = route({
  operationId: 'backchannelLogout',
  method: 'post',
  path: '/auth/backchannel-logout',
  summary:
    'The identity provider ends a session (form field `logout_token`, internal network only)',
  tags: ['auth'],
  responses: {
    200: { description: 'Acted on.', schema: z.object({}) },
    400: problem('The logout token was refused.'),
    429: problem('Too many requests.'),
    503: problem('The session store is unavailable.'),
  },
});

export const AUTH_ROUTES: readonly RouteContract[] = [
  previewInvitationRoute,
  startInvitationRoute,
  listProjectsRoute,
  getProjectRoute,
  chooseOrganisationRoute,
  draftKeyRoute,
  loginRoute,
  stepUpRoute,
  callbackRoute,
  sessionRoute,
  logoutRoute,
  listSessionsRoute,
  revokeSessionRoute,
  revokeOtherSessionsRoute,
  backchannelLogoutRoute,
];
