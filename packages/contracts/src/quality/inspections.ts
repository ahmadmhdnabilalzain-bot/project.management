import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute, LIST_CURSOR_MAX } from '../route-contract.js';
import { visibleTextSchema } from '../visible-text.js';
import {
  asMaterialRoute,
  inspectionMaterialSchema,
  materialRequestSchema,
} from './material-inspections.js';

/**
 * Work inspection requests (design `docs/design/04-quality.md` §2.4 and §3.1). The result is a
 * decision of the approval engine (`POST /workflow/steps/{stepId}/decisions`), so no route here
 * records one.
 */

export const INSPECTION_STATUSES = [
  'draft',
  'submitted',
  'scheduled',
  'returned',
  'approved',
  'approved_with_comments',
  'rejected',
  'cancelled',
] as const;
export type InspectionStatus = (typeof INSPECTION_STATUSES)[number];
export const CHECKLIST_ANSWERS = ['yes', 'no', 'na', 'unanswered'] as const;
export type ChecklistAnswer = (typeof CHECKLIST_ANSWERS)[number];
export const SLOT_KINDS = ['requested', 'proposed', 'accepted', 'confirmed'] as const;
export type SlotKind = (typeof SLOT_KINDS)[number];
/** What a person does to the booking: take the time asked for, offer another, take the offer. */
export const SLOT_ACTIONS = ['accept', 'propose', 'confirm', 'request'] as const;
export type SlotAction = (typeof SLOT_ACTIONS)[number];
export const COMMENT_ACTION_STATUSES = ['open', 'done', 'accepted'] as const;
export type CommentActionStatus = (typeof COMMENT_ACTION_STATUSES)[number];

/** What this caller may do to this request now; the server says, the screen only offers it. */
export const INSPECTION_ACTIONS = [
  'edit',
  /** The place and the work package of a draft may still change. */
  'move',
  'answer',
  /** Photos and files may be added to the attempt shown. */
  'attach',
  'submit',
  'accept',
  'propose',
  'confirm',
  'request',
  'cancel',
  'newAttempt',
  'draftActions',
] as const;
export type InspectionAction = (typeof INSPECTION_ACTIONS)[number];
export const INSPECTION_RESULTS = [
  'approved',
  'approved_with_comments',
  'revise_and_resubmit',
  'rejected',
] as const;
export type InspectionOutcome = (typeof INSPECTION_RESULTS)[number];

/** The page of a request of each kind: the web's route, and the link a notice carries. */
export const INSPECTION_PAGES = { work: 'inspections', material: 'materials' } as const;

export const INSPECTION_LIMITS = {
  choices: 1_000,
  text: 2_000,
  checklistItems: 200,
  commentActions: 50,
  page: 100,
} as const;

const words = visibleTextSchema(INSPECTION_LIMITS.text);
const disciplineCode = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/);
const lang = z.enum(['en', 'ar']);
const instant = z.iso.datetime();
const day = z.iso.date();

export const createInspectionRequestSchema = z.strictObject({
  disciplineCode,
  wbsNodeId: z.uuid(),
  locationNodeId: z.uuid(),
  /** R-52: without an inspection and test plan point, why this is inspected. */
  noItpReason: words,
  notes: words.optional(),
  lang,
});
export type CreateInspectionRequest = z.infer<typeof createInspectionRequestSchema>;

export const editInspectionRequestSchema = createInspectionRequestSchema
  .omit({ disciplineCode: true })
  // `null` removes the notes.
  .extend({ notes: words.nullable() })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, 'at least one field is required');
export type EditInspectionRequest = z.infer<typeof editInspectionRequestSchema>;

export const createMaterialInspectionRequestSchema = createInspectionRequestSchema.extend({
  material: materialRequestSchema,
});
export type CreateMaterialInspectionRequest = z.infer<typeof createMaterialInspectionRequestSchema>;

/** The delivery is replaced whole; like the place, it is fixed once the request has been sent. */
export const editMaterialInspectionRequestSchema = createMaterialInspectionRequestSchema
  .omit({ disciplineCode: true })
  .extend({ notes: words.nullable() })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, 'at least one field is required');
export type EditMaterialInspectionRequest = z.infer<typeof editMaterialInspectionRequestSchema>;

export const putChecklistRequestSchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        itemKey: z.string().min(1).max(64),
        answer: z.enum(CHECKLIST_ANSWERS),
        naReason: words.optional(),
        comment: words.optional(),
      }),
    )
    .min(1)
    .max(INSPECTION_LIMITS.checklistItems),
});
export type PutChecklistRequest = z.infer<typeof putChecklistRequestSchema>;

const slotTimes = { startsAt: instant, endsAt: instant };
export const submitInspectionRequestSchema = z.strictObject(slotTimes);
export type SubmitInspectionRequest = z.infer<typeof submitInspectionRequestSchema>;

export const inspectionSlotRequestSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('accept') }),
  z.strictObject({ action: z.literal('confirm') }),
  z.strictObject({ action: z.literal('propose'), ...slotTimes }),
  z.strictObject({ action: z.literal('request'), ...slotTimes }),
]);
export type InspectionSlotRequest = z.infer<typeof inspectionSlotRequestSchema>;

export const cancelInspectionRequestSchema = z.strictObject({ reason: words });
export type CancelInspectionRequest = z.infer<typeof cancelInspectionRequestSchema>;

export const putCommentActionsRequestSchema = z.strictObject({
  actions: z
    .array(z.strictObject({ text: words, lang, dueOn: day }))
    .max(INSPECTION_LIMITS.commentActions),
});
export type PutCommentActionsRequest = z.infer<typeof putCommentActionsRequestSchema>;

const named = z.object({ nameEn: z.string(), nameAr: z.string().nullable() });
/** A place or a work package, with what it is part of, outermost first. */
export const inspectionNodeSchema = named.extend({
  id: z.uuid(),
  code: z.string(),
  parents: z.array(named.extend({ code: z.string() })),
});
export type InspectionNode = z.infer<typeof inspectionNodeSchema>;

export const inspectionChoicesSchema = z.object({
  /** `false`: the caller does not raise requests, and the lists are empty. */
  canCreate: z.boolean(),
  /**
   * The caller's own discipline codes where they are limited, else the spellings the project's
   * appointments use, which need not cover every discipline.
   */
  disciplines: z.array(z.string()),
  /** The caller has no discipline limit, so may raise one that `disciplines` does not name. */
  anyDiscipline: z.boolean(),
  locations: z.array(
    inspectionNodeSchema.extend({
      /** The only codes a request at this place may carry; absent where any may. */
      only: z.array(z.string()).optional(),
    }),
  ),
  workPackages: z.array(inspectionNodeSchema),
  /**
   * Material inspections only: the approved material submittals the caller may pick. Absent for a
   * caller whose role may pick none, which is not the same as none being approved.
   */
  materialSubmittals: z
    .array(
      z.object({
        id: z.uuid(),
        ref: z.string().nullable(),
        titleEn: z.string().nullable(),
        titleAr: z.string().nullable(),
        /** The approved revision, the newest one decided. */
        revisionNo: z.number().int().positive(),
      }),
    )
    .optional(),
});
export type InspectionChoices = z.infer<typeof inspectionChoicesSchema>;

export const inspectionSummarySchema = z.object({
  location: inspectionNodeSchema,
  workPackage: inspectionNodeSchema,
  ownerName: named,
  id: z.uuid(),
  ref: z.string(),
  status: z.enum(INSPECTION_STATUSES),
  disciplineCode: z.string(),
  wbsNodeId: z.uuid(),
  locationNodeId: z.uuid(),
  ownerOrgId: z.uuid(),
  counterpartOrgId: z.uuid().nullable(),
  /** The first attempt is 1; the reference is shown with `-R<n-1>` from the second. */
  attemptNo: z.number().int(),
  /** The confirmed time of the current attempt. */
  scheduledFor: instant.nullable(),
  rowVersion: z.number().int(),
});
export type InspectionSummary = z.infer<typeof inspectionSummarySchema>;

export const inspectionListSchema = z.object({
  items: z.array(inspectionSummarySchema),
  nextCursor: z.string().nullable(),
});
export type InspectionList = z.infer<typeof inspectionListSchema>;

export const listInspectionsQuerySchema = z.strictObject({
  status: z.enum(INSPECTION_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(INSPECTION_LIMITS.page).default(50),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
});
export type ListInspectionsQuery = z.infer<typeof listInspectionsQuerySchema>;

export const inspectionDetailSchema = inspectionSummarySchema.extend({
  /** The attempt shown: its files are those of the record type `wir` with this id. */
  attemptId: z.uuid(),
  /** `null` for a caller shown the status and result only: the requester's own words. */
  noItpReason: z.string().nullable(),
  notes: z.string().nullable(),
  /** Why it was cancelled. `null` unless it was, and for a caller shown the status only. */
  cancelReason: z.string().nullable(),
  lang,
  result: z.enum(['approved', 'approved_with_comments', 'rejected']).nullable(),
  /**
   * What each attempt came to and why, oldest first. Empty for a caller shown the status and
   * result only.
   */
  decisions: z.array(
    z.object({
      attemptId: z.uuid(),
      attemptNo: z.number().int(),
      outcome: z.enum(['approved', 'approved_with_comments', 'rejected', 'returned']),
      comment: z.string().nullable(),
      /** When the inspector decided, and the time that had been agreed, if one had. */
      at: instant,
      agreedFor: instant.nullable(),
    }),
  ),
  /**
   * Whether the caller's company raised or inspects the request, so it may act on it. Another
   * main consultant reads the detail with `false`; the client gets none of the detail.
   */
  isInvolved: z.boolean(),
  /** The caller is told the status and result only: no words, checklist, booking or history. */
  isStatusOnly: z.boolean(),
  /** The delivery, on a material inspection, for whoever is told more than the status. */
  material: inspectionMaterialSchema.optional(),
  checklist: z.array(
    z.object({
      itemKey: z.string(),
      textEn: z.string(),
      textAr: z.string(),
      mandatory: z.boolean(),
      requesterAnswer: z.enum(CHECKLIST_ANSWERS),
      requesterNaReason: z.string().nullable(),
      inspectorAnswer: z.enum(CHECKLIST_ANSWERS),
      inspectorNaReason: z.string().nullable(),
      inspectorComment: z.string().nullable(),
    }),
  ),
  slots: z.array(
    z.object({
      kind: z.enum(SLOT_KINDS),
      startsAt: instant,
      endsAt: instant,
      byOrgId: z.uuid(),
      at: instant,
    }),
  ),
  commentActions: z.array(
    z.object({
      id: z.uuid(),
      text: z.string(),
      lang,
      dueOn: day,
      status: z.enum(COMMENT_ACTION_STATUSES),
      /** `false` while the inspector still drafts it, before the result. */
      isIssued: z.boolean(),
      rowVersion: z.number().int(),
      actions: z.array(z.enum(['done', 'accept'])),
    }),
  ),
  /** The step a result is recorded on, for whoever may decide it, and the results it takes now. */
  openStep: z
    .object({
      stepId: z.uuid(),
      rowVersion: z.number().int(),
      outcomes: z.array(z.enum(INSPECTION_RESULTS)),
    })
    .nullable(),
  counterpartName: named.nullable(),
  actions: z.array(z.enum(INSPECTION_ACTIONS)),
});
export type InspectionDetail = z.infer<typeof inspectionDetailSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const BASE = '/v1/projects/{projectId}/inspection-requests';
const ONE = `${BASE}/{inspectionId}`;
const tags = ['quality'];
const hidden = problem('Missing, or not one the caller’s company is part of');
const written = {
  200: { description: 'The request after the change', schema: inspectionDetailSchema },
  400: problem('Invalid request'),
  403: problem('Not allowed'),
  404: hidden,
  409: problem('Changed since it was read, or the same request is in progress'),
  422: problem('The state, the booking or a reference does not allow it'),
  428: problem('`If-Match` or `Idempotency-Key` is missing'),
};

export const listInspectionsRoute = defineRoute({
  operationId: 'listInspectionRequests',
  method: 'get',
  path: BASE,
  summary: 'Work inspection requests the caller may see, newest first.',
  tags,
  responses: {
    200: { description: 'The requests', schema: inspectionListSchema },
    400: problem('Invalid query'),
    403: problem('Not allowed'),
    404: problem('No such project for this caller'),
  },
});

export const inspectionChoicesRoute = defineRoute({
  operationId: 'getInspectionChoices',
  method: 'get',
  path: '/v1/projects/{projectId}/inspection-choices',
  summary: 'Whether the caller may raise a request, and the places and work packages to name.',
  tags,
  responses: {
    200: { description: 'The choices', schema: inspectionChoicesSchema },
    403: problem('Not allowed'),
    404: problem('No such project for this caller'),
  },
});

export const getInspectionRoute = defineRoute({
  operationId: 'getInspectionRequest',
  method: 'get',
  path: ONE,
  summary: 'One request with its current attempt.',
  tags,
  responses: {
    200: { description: 'The request', schema: inspectionDetailSchema },
    403: problem('Not allowed'),
    404: hidden,
  },
});

export const createInspectionRoute = defineRoute({
  operationId: 'createInspectionRequest',
  method: 'post',
  path: BASE,
  summary: 'Start a work inspection request as a draft. Needs `Idempotency-Key`.',
  tags,
  responses: {
    201: { description: 'The draft', schema: inspectionDetailSchema },
    400: written[400],
    403: written[403],
    404: hidden,
    409: written[409],
    422: written[422],
    428: written[428],
  },
});

const change = (
  operationId: string,
  method: 'patch' | 'put' | 'post',
  path: string,
  summary: string,
) => defineRoute({ operationId, method, path, summary, tags, responses: written });

export const editInspectionRoute = change(
  'editInspectionRequest',
  'patch',
  ONE,
  'Change a draft. Needs `If-Match`.',
);
export const putInspectionChecklistRoute = change(
  'putInspectionChecklist',
  'put',
  `${ONE}/checklist`,
  'Answer checklist items: the requester on a draft, the inspector once scheduled. Needs `If-Match`.',
);
export const submitInspectionRoute = change(
  'submitInspectionRequest',
  'post',
  `${ONE}/submit`,
  'Send a draft for inspection with the time asked for. Needs `If-Match` and `Idempotency-Key`.',
);
export const inspectionSlotRoute = change(
  'bookInspectionSlot',
  'post',
  `${ONE}/slots`,
  'Accept, propose, confirm or ask again for a time. Needs `If-Match` and `Idempotency-Key`.',
);
export const newInspectionAttemptRoute = change(
  'startInspectionAttempt',
  'post',
  `${ONE}/attempts`,
  'After a return or a rejection, a new draft attempt. Needs `If-Match` and `Idempotency-Key`.',
);
export const cancelInspectionRoute = change(
  'cancelInspectionRequest',
  'post',
  `${ONE}/cancel`,
  'Cancel before a result. Needs `If-Match` and `Idempotency-Key`.',
);
export const putCommentActionsRoute = change(
  'putInspectionCommentActions',
  'put',
  `${ONE}/comment-actions`,
  'The inspector’s actions for an approval with comments, before the result. Needs `If-Match`.',
);
export const completeCommentActionRoute = change(
  'completeInspectionCommentAction',
  'post',
  `${ONE}/comment-actions/{actionId}/done`,
  'The requester reports an action done. Needs `If-Match` and `Idempotency-Key`.',
);
export const acceptCommentActionRoute = change(
  'acceptInspectionCommentAction',
  'post',
  `${ONE}/comment-actions/{actionId}/accept`,
  'The inspector accepts it. Needs `If-Match` and `Idempotency-Key`.',
);

export const INSPECTION_ROUTES = [
  listInspectionsRoute,
  inspectionChoicesRoute,
  getInspectionRoute,
  createInspectionRoute,
  editInspectionRoute,
  putInspectionChecklistRoute,
  submitInspectionRoute,
  inspectionSlotRoute,
  newInspectionAttemptRoute,
  cancelInspectionRoute,
  putCommentActionsRoute,
  completeCommentActionRoute,
  acceptCommentActionRoute,
] as const;

export const MATERIAL_INSPECTION = {
  list: asMaterialRoute(listInspectionsRoute),
  choices: asMaterialRoute(inspectionChoicesRoute),
  get: asMaterialRoute(getInspectionRoute),
  create: asMaterialRoute(createInspectionRoute),
  edit: asMaterialRoute(editInspectionRoute),
  checklist: asMaterialRoute(putInspectionChecklistRoute),
  submit: asMaterialRoute(submitInspectionRoute),
  book: asMaterialRoute(inspectionSlotRoute),
  newAttempt: asMaterialRoute(newInspectionAttemptRoute),
  cancel: asMaterialRoute(cancelInspectionRoute),
  commentActions: asMaterialRoute(putCommentActionsRoute),
  complete: asMaterialRoute(completeCommentActionRoute),
  accept: asMaterialRoute(acceptCommentActionRoute),
} as const;
export const MATERIAL_INSPECTION_ROUTES = Object.values(MATERIAL_INSPECTION);
