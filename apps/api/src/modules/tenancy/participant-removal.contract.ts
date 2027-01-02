import { defineRoute, PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '@pm/contracts';
import { z } from 'zod';

const MAX_REASON = 500;

export const removalRequestSchema = z.strictObject({
  reason: z.string().trim().min(1).max(MAX_REASON),
  /** The company that receives what the leaving one alone is responsible for. */
  handOverTo: z.uuid().optional(),
});
export type RemovalRequest = z.infer<typeof removalRequestSchema>;

/** Counts only: no id, title or name of a record. */
const heldRecordsSchema = z.object({ recordType: z.string(), records: z.number().int() });

export const REMOVAL_NOTICE_CODES = [
  'EVERYTHING_MOVES',
  'RFIS_LIMITS',
  'CLAIMS_WITHOUT_AMOUNT',
  'NAMED_AS_LATER_REVIEWER',
  'OPEN_BLOCKERS',
  'RFIS_AWAITING_ANSWER',
  'OPEN_INSPECTIONS',
] as const;

const takeBackSchema = z.object({
  recordType: z.string(),
  recordId: z.uuid(),
  reference: z.string().nullable(),
});

export const removalPreviewSchema = z.object({
  participantId: z.uuid(),
  organisationId: z.uuid(),
  /** What the company alone is responsible for. Empty: nothing needs a new holder. */
  records: z.array(heldRecordsSchema),
  /** The companies that may receive them. */
  receivers: z.array(
    z.object({
      organisationId: z.uuid(),
      nameEn: z.string(),
      nameAr: z.string().nullable(),
      /**
       * `NAMED_PEOPLE`: the client side and consultants take no records about other people.
       * `REVIEWING`: it has a review open on a record it would own.
       */
      blockedBy: z.enum(['NAMED_PEOPLE', 'REVIEWING']).nullable(),
      /** The numbers of the records it is reviewing; empty unless it is. */
      reviewing: z.array(z.string()),
      /** Payment claims it would not be given, because it is no party of their contract. */
      claimsThatStay: z.number().int(),
    }),
  ),
  /** What the host should know before it confirms, in words to show as they are. */
  notices: z.array(z.object({ code: z.enum(REMOVAL_NOTICE_CODES), message: z.string() })),
  /**
   * Records still only in the company's own internal check. The removal returns them to draft and
   * hands them over with the other drafts. Their open steps are not counted in `openSteps`.
   */
  takeBack: z.array(takeBackSchema),
  /** Approval steps the company still has to decide. */
  openSteps: z.number().int(),
  /** Why this appointment cannot be ended at all, whoever receives the records. */
  blockers: z.array(z.enum(['HOST', 'CONTRACT_ROLE', 'OPEN_STEPS'])),
});
export type RemovalPreview = z.infer<typeof removalPreviewSchema>;

export const removalResultSchema = z.object({
  participantId: z.uuid(),
  status: z.literal('removed'),
  handedOver: z.array(heldRecordsSchema),
  /** The first of them only: `takenBackCount` is the whole number. */
  takenBack: z.array(takeBackSchema),
  takenBackCount: z.number().int(),
});
export type RemovalResult = z.infer<typeof removalResultSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const common = {
  401: problem('Not signed in.'),
  403: problem('Not permitted, or the caller is not the host organisation of the project.'),
  404: problem('Not found, or not visible to the caller.'),
};

const PATH = '/v1/projects/{projectId}/participants/{participantId}/removal';

export const getRemovalPreviewRoute = defineRoute({
  operationId: 'getParticipantRemovalPreview',
  method: 'get',
  path: PATH,
  summary: 'What a company alone is responsible for, and who may receive it',
  tags: ['participants'],
  responses: {
    200: { description: 'The preview.', schema: removalPreviewSchema },
    ...common,
  },
});

export const removeParticipantRoute = defineRoute({
  operationId: 'removeParticipant',
  method: 'post',
  path: PATH,
  summary: 'Hand over the records of a company and remove it from the project',
  tags: ['participants'],
  idempotency: 'required',
  responses: {
    200: { description: 'Removed.', schema: removalResultSchema },
    400: problem('IDEMPOTENCY_KEY_REQUIRED or IDEMPOTENCY_KEY_INVALID.'),
    409: problem(
      'RECORDS_TO_HAND_OVER, CONFLICT when the state does not allow a removal, or IDEMPOTENCY_IN_PROGRESS.',
    ),
    422: problem(
      'REFERENCE_INVALID for a company that may not receive the records, OPEN_STEPS, APPOINTMENT_HAS_FOREIGN_CONTRACT_ROLES or IDEMPOTENCY_KEY_REUSED.',
    ),
    ...common,
  },
});
