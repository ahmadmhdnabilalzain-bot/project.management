import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** Who is told: the company that owes the report, or the consultant supervising it. */
export const DSR_GAP_AUDIENCES = ['contractor', 'consultant'] as const;

/** A working day closed without the daily report of a company that reports. Ids and codes only. */
export const dsrGapRaisedV1 = defineEventContract({
  type: 'dsr_gap.raised.v1',
  aggregateType: 'dsr_gap',
  payload: z.strictObject({
    organisation_id: z.uuid().meta({ sensitivity: 'S0' }),
    report_date: z.iso.date().meta({ sensitivity: 'S0' }),
    audience: z.enum(DSR_GAP_AUDIENCES).meta({ sensitivity: 'S0' }),
  }),
});
