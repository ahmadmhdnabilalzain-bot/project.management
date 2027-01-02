import { z } from 'zod';
import { inspectionNodeSchema } from '../quality/inspections.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute, LIST_CURSOR_MAX } from '../route-contract.js';
import { visibleTextSchema } from '../visible-text.js';
import {
  PERMIT_ACTIONS,
  HSE_LIMIT_KEYS,
  PTW_CHECK_DETAILS,
  PTW_CHECK_KEYS,
  PTW_FILE_ROLES,
  PTW_READING_KINDS,
  PTW_STATUSES,
  PTW_TEAM_ROLES,
  PTW_TYPE_KEYS,
} from './permit-values.js';

/**
 * Permits to work (design `docs/design/04-hse-core.md` §3.1 and §6.3). Issue and authorise are
 * decisions of the approval engine (`POST /workflow/steps/{stepId}/decisions`).
 */
export const PTW_LIMITS = { text: 2_000, team: 50, page: 100, choices: 500 } as const;

const words = visibleTextSchema(PTW_LIMITS.text);
const lang = z.enum(['en', 'ar']);
const instant = z.iso.datetime();

const draftFields = {
  locationNodeId: z.uuid(),
  wbsNodeId: z.uuid(),
  description: words,
  lang,
  validFrom: instant,
  validTo: instant,
};
export const createPermitSchema = z.strictObject({ type: z.enum(PTW_TYPE_KEYS), ...draftFields });
export type CreatePermit = z.infer<typeof createPermitSchema>;

export const editPermitSchema = z
  .strictObject({
    ...draftFields,
    /** Attachment ids of this permit, by the part they play. `null` takes one away. */
    files: z.partialRecord(z.enum(PTW_FILE_ROLES), z.uuid().nullable()),
  })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, 'at least one field is required');
export type EditPermit = z.infer<typeof editPermitSchema>;

/** The whole list: it replaces what was there. */
export const putPermitTeamSchema = z.strictObject({
  members: z
    .array(
      z
        .strictObject({
          workerId: z.uuid().optional(),
          userId: z.uuid().optional(),
          employerOrgId: z.uuid(),
          role: z.enum(PTW_TEAM_ROLES),
        })
        .refine(
          (member) => (member.workerId === undefined) !== (member.userId === undefined),
          'name exactly one of workerId and userId',
        ),
    )
    .max(PTW_LIMITS.team),
});
export type PutPermitTeam = z.infer<typeof putPermitTeamSchema>;

export const addPermitReadingSchema = z.strictObject({
  kind: z.enum(PTW_READING_KINDS),
  /** A gas test carries its value; a confirmation carries none. */
  value: z.number().min(0).max(1_000_000).multipleOf(0.001).optional(),
  instrumentRef: visibleTextSchema(100).optional(),
});
export type AddPermitReading = z.infer<typeof addPermitReadingSchema>;

export const submitPermitSchema = z.strictObject({
  /** The holder declares that everyone on the team list has had the site induction. */
  teamInducted: z.boolean(),
});
export type SubmitPermit = z.infer<typeof submitPermitSchema>;

export const permitReasonSchema = z.strictObject({ reason: words });
export type PermitReason = z.infer<typeof permitReasonSchema>;

export const acknowledgeConflictSchema = z.strictObject({
  conflictingPermitId: z.uuid(),
  reason: words,
});
export type AcknowledgeConflict = z.infer<typeof acknowledgeConflictSchema>;

export const renewPermitSchema = z.strictObject({
  validTo: instant,
  conditionsConfirmed: z.literal(true),
});
export type RenewPermit = z.infer<typeof renewPermitSchema>;

export const closePermitSchema = z.strictObject({
  handbackNote: words,
  siteLeftSafe: z.literal(true),
});
export type ClosePermit = z.infer<typeof closePermitSchema>;

export const putHseLimitsSchema = z.strictObject({
  limits: z
    .array(
      z.strictObject({
        key: z.enum(HSE_LIMIT_KEYS),
        value: z.number().min(0).max(1_000_000).multipleOf(0.001),
        /** Who set it and from what document. */
        sourceNote: words,
      }),
    )
    .min(1)
    .max(HSE_LIMIT_KEYS.length),
});
export type PutHseLimits = z.infer<typeof putHseLimitsSchema>;

export const hseLimitListSchema = z.object({
  items: z.array(
    z.object({
      key: z.enum(HSE_LIMIT_KEYS),
      value: z.number(),
      sourceNote: z.string(),
      /** The caller’s company’s stricter limit; otherwise the project’s. */
      own: z.boolean(),
    }),
  ),
});
export type HseLimitList = z.infer<typeof hseLimitListSchema>;

export const permitSummarySchema = z.object({
  id: z.uuid(),
  ref: z.string(),
  type: z.enum(PTW_TYPE_KEYS),
  status: z.enum(PTW_STATUSES),
  /** Work may be done under it at this moment: started, not ended, not suspended or closed. */
  usableNow: z.boolean(),
  locationNodeId: z.uuid(),
  /** `null` for a company that reads only what its safety needs (`limited`). */
  wbsNodeId: z.uuid().nullable(),
  ownerOrgId: z.uuid(),
  /** The company that holds the permit. */
  holderName: z.object({ en: z.string(), ar: z.string().nullable() }),
  validFrom: instant,
  validTo: instant,
  rowVersion: z.number().int(),
});
export type PermitSummary = z.infer<typeof permitSummarySchema>;

export const permitListSchema = z.object({
  items: z.array(permitSummarySchema),
  nextCursor: z.string().nullable(),
});
export type PermitList = z.infer<typeof permitListSchema>;

export const listPermitsQuerySchema = z.strictObject({
  status: z.enum(PTW_STATUSES).optional(),
  locationNodeId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(PTW_LIMITS.page).default(50),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
});
export type ListPermitsQuery = z.infer<typeof listPermitsQuerySchema>;

export const permitDetailSchema = permitSummarySchema.extend({
  /**
   * The caller is another contractor: it gets the number, kind, place, time, state and holding
   * company, and every other field is empty. The client side, the consultants and the holder get
   * the whole.
   */
  limited: z.boolean(),
  /** Whether an authoriser decides after the issuer. */
  twoRole: z.boolean(),
  /** What the caller may do now. Issue and authorise are `openStep`. */
  actions: z.array(z.enum(PERMIT_ACTIONS)),
  description: z.string().nullable(),
  lang: lang.nullable(),
  holderUserId: z.uuid().nullable(),
  issuerUserId: z.uuid().nullable(),
  authoriserUserId: z.uuid().nullable(),
  files: z.partialRecord(z.enum(PTW_FILE_ROLES), z.uuid()),
  /** Named people: only the company that holds the permit gets them; others get `null`. */
  team: z
    .array(
      z.object({
        workerId: z.uuid().nullable(),
        userId: z.uuid().nullable(),
        name: z.string().nullable(),
        employerOrgId: z.uuid(),
        role: z.enum(PTW_TEAM_ROLES),
      }),
    )
    .nullable(),
  readings: z.array(
    z.object({
      kind: z.enum(PTW_READING_KINDS),
      value: z.number().nullable(),
      withinLimit: z.boolean(),
      takenAt: instant,
    }),
  ),
  /** The results of the last time the checks ran. */
  checks: z.array(
    z.object({
      key: z.enum(PTW_CHECK_KEYS),
      passed: z.boolean(),
      detail: z.enum(PTW_CHECK_DETAILS),
    }),
  ),
  /** Incompatible permits that overlap this one in place and time. */
  conflicts: z.array(
    z.object({
      permitId: z.uuid(),
      ref: z.string(),
      type: z.enum(PTW_TYPE_KEYS),
      acknowledged: z.boolean(),
    }),
  ),
  history: z.array(
    z.object({
      from: z.enum(PTW_STATUSES).nullable(),
      to: z.enum(PTW_STATUSES),
      at: instant,
      cause: z.enum(['user', 'expiry']),
    }),
  ),
  suspendedReason: z.string().nullable(),
  /** The next period somebody asked for and nobody has approved yet. */
  renewalRequest: z.object({ validTo: instant, requestedBy: z.uuid(), at: instant }).nullable(),
  rejectedReason: z.string().nullable(),
  /** The step to issue or authorise, for whoever may decide it. */
  openStep: z
    .object({ stepId: z.uuid(), stepKey: z.string(), rowVersion: z.number().int() })
    .nullable(),
});
export type PermitDetail = z.infer<typeof permitDetailSchema>;

/** What a new request may name. */
export const permitChoicesSchema = z.object({
  /** `false`: the caller does not raise permits, and the lists are empty. */
  canCreate: z.boolean(),
  locations: z.array(inspectionNodeSchema),
  workPackages: z.array(inspectionNodeSchema),
  /** Who can be named on a team: the caller's own people, and nobody else's. */
  people: z.array(
    z.object({
      userId: z.uuid().nullable(),
      workerId: z.uuid().nullable(),
      name: z.string(),
      employerOrgId: z.uuid(),
    }),
  ),
});
export type PermitChoices = z.infer<typeof permitChoicesSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const PROJECT = '/v1/projects/{projectId}';
const BASE = `${PROJECT}/permits`;
const ONE = `${BASE}/{permitId}`;
const tags = ['hse'];
const hidden = problem('Missing, or not one the caller may see');
const written = {
  200: { description: 'The permit after the change', schema: permitDetailSchema },
  400: problem('Invalid request'),
  403: problem('Not allowed'),
  404: hidden,
  409: problem('Changed since it was read, or the same request is in progress'),
  422: problem('The state, the clock or a check does not allow it; see `code`'),
  428: problem('`If-Match` or `Idempotency-Key` is missing'),
};

export const listPermitsRoute = defineRoute({
  operationId: 'listPermits',
  method: 'get',
  path: BASE,
  summary: 'Permits to work the caller may see, newest first.',
  tags,
  responses: {
    200: { description: 'The permits', schema: permitListSchema },
    400: problem('Invalid query'),
    403: problem('Not allowed'),
    404: problem('No such project for this caller'),
  },
});

export const permitChoicesRoute = defineRoute({
  operationId: 'getPermitChoices',
  method: 'get',
  path: `${PROJECT}/permit-choices`,
  summary: 'Whether the caller may ask for a permit, and the places and work packages to name.',
  tags,
  responses: {
    200: { description: 'The choices', schema: permitChoicesSchema },
    403: problem('Not allowed'),
    404: problem('No such project for this caller'),
  },
});

export const getPermitRoute = defineRoute({
  operationId: 'getPermit',
  method: 'get',
  path: ONE,
  summary: 'One permit.',
  tags,
  responses: {
    200: { description: 'The permit', schema: permitDetailSchema },
    403: problem('Not allowed'),
    404: hidden,
  },
});

export const createPermitRoute = defineRoute({
  operationId: 'createPermit',
  method: 'post',
  path: BASE,
  summary: 'Start a permit request. Needs `Idempotency-Key`.',
  tags,
  responses: { ...written, 201: { description: 'The request', schema: permitDetailSchema } },
});

const change = (
  operationId: string,
  method: 'post' | 'patch' | 'put',
  suffix: string,
  summary: string,
) =>
  defineRoute({
    operationId,
    method,
    path: `${ONE}${suffix}`,
    summary,
    tags,
    responses: written,
  });
const POSTS = 'Needs `If-Match` and `Idempotency-Key`.';

export const editPermitRoute = change(
  'editPermit',
  'patch',
  '',
  'Change a request that is not sent yet. Needs `If-Match`.',
);
export const putPermitTeamRoute = change(
  'putPermitTeam',
  'put',
  '/team',
  'Replace the team list of a request. Needs `If-Match`.',
);
export const addPermitReadingRoute = change(
  'addPermitReading',
  'post',
  '/readings',
  `Record a gas test or a confirmation; the server judges it. ${POSTS}`,
);
export const submitPermitRoute = change(
  'submitPermit',
  'post',
  '/submit',
  `Send the request, or a rejected one again, to the issuer. ${POSTS}`,
);
export const acknowledgeConflictRoute = change(
  'acknowledgePermitConflict',
  'post',
  '/conflict-acks',
  `The issuer accepts an overlap and says why. ${POSTS}`,
);
export const acceptPermitRoute = change(
  'acceptPermit',
  'post',
  '/accept',
  `The holder accepts the conditions and work starts. ${POSTS}`,
);
export const requestPermitRenewalRoute = change(
  'requestPermitRenewal',
  'post',
  '/renewal-request',
  `Ask for the next period. A second person approves it. ${POSTS}`,
);
export const renewPermitRoute = change(
  'renewPermit',
  'post',
  '/renew',
  `Approve the period asked for, before the end, after the checks run again. ${POSTS}`,
);
export const suspendPermitRoute = change(
  'suspendPermit',
  'post',
  '/suspend',
  `Stop the work at once. ${POSTS}`,
);
export const liftPermitSuspensionRoute = change(
  'liftPermitSuspension',
  'post',
  '/lift-suspension',
  `Let the work go on; not by the person who stopped it. ${POSTS}`,
);
export const closePermitRoute = change(
  'closePermit',
  'post',
  '/close',
  `Hand back and close. ${POSTS}`,
);

const limits = {
  200: { description: 'The limits', schema: hseLimitListSchema },
  400: problem('Invalid request'),
  403: problem('Not allowed'),
  404: problem('No such project for this caller'),
  422: problem('Refused; see `code`'),
};
export const listHseLimitsRoute = defineRoute({
  operationId: 'listHseLimits',
  method: 'get',
  path: `${PROJECT}/hse-limits`,
  summary: 'The gas limits of the project, and the stricter ones of the caller’s company.',
  tags,
  responses: limits,
});
export const putHseLimitsRoute = defineRoute({
  operationId: 'putHseLimits',
  method: 'put',
  path: `${PROJECT}/hse-limits`,
  summary: 'The project’s limits, set by the host’s safety role.',
  tags,
  responses: limits,
});
export const putOwnHseLimitsRoute = defineRoute({
  operationId: 'putOwnHseLimits',
  method: 'put',
  path: `${PROJECT}/hse-limits/own`,
  summary: 'A contractor’s stricter limits for its own permits.',
  tags,
  responses: limits,
});

export const PERMIT_ROUTES = [
  listPermitsRoute,
  permitChoicesRoute,
  getPermitRoute,
  createPermitRoute,
  editPermitRoute,
  putPermitTeamRoute,
  addPermitReadingRoute,
  submitPermitRoute,
  acknowledgeConflictRoute,
  acceptPermitRoute,
  requestPermitRenewalRoute,
  renewPermitRoute,
  suspendPermitRoute,
  liftPermitSuspensionRoute,
  closePermitRoute,
  listHseLimitsRoute,
  putHseLimitsRoute,
  putOwnHseLimitsRoute,
] as const;
