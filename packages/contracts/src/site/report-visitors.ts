import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { partyClassSchema } from '../tenancy/party-catalogue.js';
import { MAX_DSR_TEXT_LENGTH } from './report-values.js';

/**
 * A visit of the day (design 03 section 3.1, `dsr_visitors`): which company, how many, why and
 * when. No person is named: names are restricted records of their own (section 2.4).
 */
export const DSR_VISITOR_LIMITS = { perReport: 200, headcount: 1000 } as const;

/** Why a visit contradicts itself, or nothing. The database holds the same rule. */
export function visitorFault(visit: {
  readonly timeIn: string;
  readonly timeOut: string | null;
}): { readonly field: 'timeOut'; readonly message: string } | null {
  return visit.timeOut !== null && Date.parse(visit.timeOut) < Date.parse(visit.timeIn)
    ? { field: 'timeOut', message: 'nobody leaves before arriving' }
    : null;
}

/** The values of a visit an amendment may correct: everything but the company on record. */
export const visitorValues = {
  visitorOrganisation: moneyFreeText(z.string().trim().min(1).max(200)),
  partyClass: partyClassSchema,
  headcount: z.number().int().min(1).max(DSR_VISITOR_LIMITS.headcount),
  purpose: moneyFreeText(z.string().trim().min(1).max(MAX_DSR_TEXT_LENGTH)),
  timeIn: z.iso.datetime(),
  timeOut: z.iso.datetime().nullable(),
};

const requestFields = {
  ...visitorValues,
  timeOut: visitorValues.timeOut.default(null),
  /** The company on record, when the visitors are of one that is on the project. */
  visitorOrgId: z.uuid().nullable().default(null),
  lang: z.enum(['en', 'ar']).default('en'),
};

export const addDsrVisitorRequestSchema = z.strictObject({
  clientId: z.uuid().optional(),
  ...requestFields,
});
export type AddDsrVisitorRequest = z.infer<typeof addDsrVisitorRequestSchema>;

export const updateDsrVisitorRequestSchema = z.strictObject(requestFields);
export type UpdateDsrVisitorRequest = z.infer<typeof updateDsrVisitorRequestSchema>;

export const dsrVisitorSchema = z.object({
  id: z.uuid(),
  clientId: z.uuid().nullable(),
  visitorOrganisation: z.string(),
  visitorOrgId: z.uuid().nullable(),
  partyClass: partyClassSchema,
  headcount: z.number().int(),
  purpose: z.string(),
  timeIn: z.iso.datetime(),
  timeOut: z.iso.datetime().nullable(),
  lang: z.enum(['en', 'ar']),
  rowVersion: z.number().int(),
});
export type DsrVisitor = z.infer<typeof dsrVisitorSchema>;
