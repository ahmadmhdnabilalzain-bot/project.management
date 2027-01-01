/**
 * Where the approved sample is kept (design material samples 2.5 and 3.4): a log of moves that is
 * only ever added to. The register shows the latest one.
 */
import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { defineRoute } from '../route-contract.js';
import { problem } from './samples.js';

export const CUSTODY_EVENT_KINDS = [
  'recorded',
  'moved',
  'loaned',
  'returned',
  'consumed_in_works',
  'disposed',
  'lost',
] as const;
export type CustodyEventKind = (typeof CUSTODY_EVENT_KINDS)[number];

/** After one of these the sample is gone, and nothing more is recorded. */
export const CUSTODY_ENDING_KINDS: readonly CustodyEventKind[] = [
  'consumed_in_works',
  'disposed',
  'lost',
];

export const CUSTODY_PLACE_KINDS = [
  'sample_room',
  'sample_board',
  'site_office',
  'consultant_office',
  'client_office',
  'supplier',
  'other',
] as const;

export const MAX_CUSTODY_PLACE = 200;
export const MAX_CUSTODY_NOTE = 500;
export const MAX_CUSTODY_EVENTS = 200;

const line = (max: number) => moneyFreeText(z.string().trim().min(1).max(max));

export const custodyEventRequestSchema = z
  .strictObject({
    eventKind: z.enum(CUSTODY_EVENT_KINDS),
    placeKind: z.enum(CUSTODY_PLACE_KINDS).nullable().default(null),
    placeText: line(MAX_CUSTODY_PLACE).nullable().default(null),
    placeLocationNodeId: z.uuid().nullable().default(null),
    holderOrganisationId: z.uuid(),
    note: line(MAX_CUSTODY_NOTE).nullable().default(null),
  })
  .superRefine((event, context) => {
    const gone = CUSTODY_ENDING_KINDS.includes(event.eventKind);
    // A sample that still exists is somewhere; one that is gone is nowhere.
    for (const field of ['placeKind', 'placeText'] as const) {
      if ((event[field] === null) !== gone) {
        context.addIssue({
          code: 'custom',
          path: [field],
          message: gone ? 'A sample that is gone has no place.' : 'Say where the sample is.',
        });
      }
    }
    if (gone && event.placeLocationNodeId !== null) {
      context.addIssue({
        code: 'custom',
        path: ['placeLocationNodeId'],
        message: 'A sample that is gone has no place.',
      });
    }
  });
export type CustodyEventRequest = z.infer<typeof custodyEventRequestSchema>;
export type CustodyEventRequestInput = z.input<typeof custodyEventRequestSchema>;

const nameSchema = z.object({ nameEn: z.string(), nameAr: z.string().nullable() });

export const custodyEventSchema = z.object({
  id: z.uuid(),
  /** 1 for the first, in the order they were recorded. */
  seq: z.number().int(),
  eventKind: z.enum(CUSTODY_EVENT_KINDS),
  placeKind: z.enum(CUSTODY_PLACE_KINDS).nullable(),
  placeText: z.string().nullable(),
  placeLocationNodeId: z.uuid().nullable(),
  holder: nameSchema,
  note: z.string().nullable(),
  recordedAt: z.iso.datetime({ offset: true }),
});
export type CustodyEvent = z.infer<typeof custodyEventSchema>;

export const custodyLogSchema = z.object({
  /** Oldest first. */
  data: z.array(custodyEventSchema),
});
export type CustodyLog = z.infer<typeof custodyLogSchema>;

const PATH = '/v1/projects/{projectId}/approved-samples/{approvedSampleId}/custody-events';
const tags = ['approved-samples'];
const forbidden = problem('The caller may not do this');
const hidden = problem('No such approved sample');

export const listCustodyEventsRoute = defineRoute({
  operationId: 'listCustodyEvents',
  method: 'get',
  path: PATH,
  summary: 'Where the sample has been',
  tags,
  responses: {
    200: { description: 'The log', schema: custodyLogSchema },
    403: forbidden,
    404: hidden,
  },
});

export const addCustodyEventRoute = defineRoute({
  operationId: 'addCustodyEvent',
  method: 'post',
  path: PATH,
  summary: 'Record where the sample is now. Needs `Idempotency-Key`.',
  tags,
  responses: {
    201: { description: 'The log with the new entry', schema: custodyLogSchema },
    400: problem('Invalid request or missing key'),
    403: forbidden,
    404: hidden,
    422: problem('CUSTODY_CLOSED, MONEY_IN_TEXT, REFERENCE_INVALID or a full log'),
  },
});

export const CUSTODY_ROUTES = [listCustodyEventsRoute, addCustodyEventRoute] as const;
