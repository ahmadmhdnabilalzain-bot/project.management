import { z } from 'zod';
import { MAX_SESSION_PROJECTS, sessionProjectSchema } from '../auth/index.js';
import { problem, route } from '../auth/route-helpers.js';
import type { RouteContract } from '../route-contract.js';

/** What the phone app needs before anybody has signed in (ADR-0021). */
export const mobileInstallationSchema = z.object({
  /** The sign-in server of this installation. */
  issuer: z.url(),
  clientId: z.string(),
  /** The oldest app version this installation still serves. */
  minimumAppVersion: z.string(),
});
export type MobileInstallation = z.infer<typeof mobileInstallationSchema>;

export const mobileMeSchema = z.object({
  userId: z.uuid(),
  displayName: z.string(),
  locale: z.string(),
  companies: z.array(z.object({ organisationId: z.uuid(), name: z.string() })),
  /** The company acted for: named by `X-PM-Company`, or the only one. Null until chosen. */
  organisationId: z.uuid().nullable(),
  /** The projects of that company; empty while none is chosen. */
  projects: z.array(sessionProjectSchema).max(MAX_SESSION_PROJECTS),
});
export type MobileMe = z.infer<typeof mobileMeSchema>;

const tags = ['mobile'];

export const mobileInstallationRoute = route({
  operationId: 'getMobileInstallation',
  method: 'get',
  path: '/mobile/installation',
  summary: 'How the phone app signs in to this installation',
  tags,
  responses: {
    200: { description: 'The installation.', schema: mobileInstallationSchema },
    404: problem('This installation offers no phone app.'),
    429: problem('Too many requests.'),
  },
});

export const mobileMeRoute = route({
  operationId: 'getMobileMe',
  method: 'get',
  path: '/v1/mobile/me',
  summary: 'The person the phone is signed in as, with their companies and projects',
  tags,
  responses: {
    200: { description: 'The person.', schema: mobileMeSchema },
    401: problem('No usable access token.'),
    404: problem('This installation offers no phone app.'),
    429: problem('Too many requests.'),
    503: problem('The sign-in server cannot be reached.'),
  },
});

export const MOBILE_ROUTES: readonly RouteContract[] = [mobileInstallationRoute, mobileMeRoute];
