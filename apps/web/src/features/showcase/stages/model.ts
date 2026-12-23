/** The stages data: this folder's file and the bids of `demo-seed/09`. */
import { z } from 'zod';
import { dayFrom } from '../seed';

export const STAGE_IDS = ['design', 'tender', 'construction', 'handover'] as const;
export type StageId = (typeof STAGE_IDS)[number];

const n = z.number();
const s = z.string();
const scoresByBid = z.record(s, n);

/** The data counts days from today, so a date can land on a day off: it moves off it. */
const notOn = (daysOff: readonly number[], step: 1 | -1 = -1) =>
  s.transform((value) => {
    let date = value;
    while (daysOff.includes(new Date(`${date}T00:00:00Z`).getUTCDay()) || date.endsWith('-01-01')) {
      date = dayFrom(date, step);
    }
    return date;
  });
/** The developer and the consultants work Monday to Friday; the site Monday to Saturday. */
const officeDate = notOn([0, 6]);
const siteDate = notOn([0]);
/** Forwards, so that bids are never opened on the day they close. */
const openingDate = notOn([0, 6], 1);

export const stagesSchema = z.object({
  stages: z.array(
    z.object({
      id: z.enum(STAGE_IDS),
      start_date: s,
      end_date: s,
      state: z.enum(['done', 'current', 'ahead']),
    }),
  ),
  design: z.array(
    z.object({
      id: s,
      kind: z.enum(['brief', 'appointment', 'soil', 'design']),
      date: officeDate,
      by: s,
      approved: z.boolean(),
      title: s,
      title_ar: s,
      fixed: s,
      fixed_ar: s,
      approval: s.optional(),
    }),
  ),
  specifications: z.array(
    z.object({
      section: s,
      title: s,
      title_ar: s,
      systems: s,
      systems_ar: s,
      by: s,
      makers: z.array(s),
    }),
  ),
  estimate: z.object({
    date: officeDate,
    by: s,
    lines: z.array(z.object({ item: s, item_ar: s, amount_aed: n })),
  }),
  tender: z.object({
    documents: z.array(z.object({ name: s, name_ar: s })),
    invited: z.array(z.object({ name: s, answer: z.enum(['bid', 'declined', 'no_answer']) })),
    clarifications: z.array(
      z.object({ id: s, date: officeDate, question: s, question_ar: s, answer: s, answer_ar: s }),
    ),
    opening: z.object({ date: openingDate, present: z.array(s), present_ar: z.array(s) }),
    criteria: z.array(z.object({ name: s, name_ar: s, weight: n, scores: scoresByBid })),
    bill: z.array(z.object({ item: s, item_ar: s, prices: scoresByBid })),
  }),
  contract_set: z.array(z.object({ name: s, name_ar: s, ref: s, revision: s })),
  construction: z.array(
    z.object({ date: siteDate, title: s, title_ar: s, approval: s.optional() }),
  ),
});
export type StagesData = z.infer<typeof stagesSchema>;

export const bidsSchema = z.object({
  provisional_tender: z.object({
    tender: z.object({
      title: s,
      run_by_company: s,
      issued_date: officeDate,
      bid_deadline_date: officeDate,
      bids_opened_date: openingDate,
      technical_weight: n,
      commercial_weight: n,
      addenda: z.array(z.object({ id: s, date: officeDate, title: s })),
      bidders: z.array(
        z.object({
          id: s,
          name: s,
          company: s.nullable(),
          status: z.enum(['awarded', 'evaluated', 'rejected_non_compliant']),
          price_aed: n,
          programme_months: n,
          technical_score: n,
          commercial_score: n.nullable(),
          total_score: n.nullable(),
          rank: n.nullable(),
          note: s,
        }),
      ),
      recommendation: z.object({ date: officeDate, note: s }),
      owner_decision: z.object({ date: officeDate, outcome: s }),
      award: z.object({ bidder: s, company: s, price_aed: n, date: officeDate }),
    }),
  }),
});
export type Tender = z.infer<typeof bidsSchema>['provisional_tender']['tender'];
