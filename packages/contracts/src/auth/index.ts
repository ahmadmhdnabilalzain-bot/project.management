import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import type { RouteContract } from '../route-contract.js';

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
  'STEP_UP_NOT_SATISFIED',
  'LOGIN_BUSY',
  'RATE_LIMITED',
  'SESSION_STORE_UNAVAILABLE',
  'LOGIN_FAILED',
] as const;
export const loginFailedCodeSchema = z.enum(LOGIN_FAILED_CODES);
export type LoginFailedCode = z.infer<typeof loginFailedCodeSchema>;

const timestamp = z.iso.datetime({ offset: true });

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
    }),
    idleExpiresAt: timestamp,
    absoluteExpiresAt: timestamp,
    acr: z.string(),
    authTime: timestamp,
  }),
]);
export type SessionResponse = z.infer<typeof sessionResponseSchema>;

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

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const redirect = (description: string) => ({ description, schema: z.null() });

const route = <const T extends RouteContract>(contract: T): T => contract;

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

export const AUTH_ROUTES: readonly RouteContract[] = [
  loginRoute,
  callbackRoute,
  sessionRoute,
  logoutRoute,
  listSessionsRoute,
  revokeSessionRoute,
  revokeOtherSessionsRoute,
];
