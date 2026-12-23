/** The stages data: this folder's file and the bids of `demo-seed/09`. */
import { z } from 'zod';
import { dayFrom, uaeToday } from '../seed';
import { isDayOff } from '../working-days';

export const STAGE_IDS = ['design', 'tender', 'construction', 'handover'] as const;
export type StageId = (typeof STAGE_IDS)[number];

const n = z.number();
const s = z.string();
const scoresByBid = z.record(s, n);

/** The data counts days from today, so a date can land on a day off: it moves off it. */
const notOn = (saturdayWorked: boolean, step: 1 | -1 = -1) =>
  s.transform((value) => {
    let date = value;
    while (isDayOff(date, saturdayWorked)) date = dayFrom(date, step);
    return date;
  });
/** The developer and the consultants work Monday to Friday; the site Monday to Saturday. */
const officeDate = notOn(false);
const siteDate = notOn(true);
/** A stage's limit still to come is a date of the contract or the plan, which stays as written. */
const stageDate = s.transform((value) => (value > uaeToday() ? value : officeDate.parse(value)));
/** Forwards, so that bids are never opened on the day they close. */
const openingDate = notOn(false, 1);

const step = z
  .object({
    id: s,
    date: siteDate,
    /** A day of the developer's or the consultant's week, not the site's. */
    office: z.boolean().optional(),
    title: s,
    title_ar: s,
    note: s.optional(),
    note_ar: s.optional(),
    approval: s.optional(),
  })
  .transform((event) => (event.office ? { ...event, date: officeDate.parse(event.date) } : event));

/** `data/stages.yaml`: what every party may read. */
export const stagesSchema = z.object({
  stages: z.array(
    z.object({
      id: z.enum(STAGE_IDS),
      start_date: stageDate,
      end_date: stageDate,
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
  award: z.object({
    title: s,
    title_ar: s,
    run_by_company: s,
    winner: s,
    winner_company: s,
    issued_date: officeDate,
    deadline_date: officeDate,
    opened_date: openingDate,
    approved_date: officeDate,
    award_date: officeDate,
    addenda: z.array(z.object({ id: s, date: officeDate, title: s, title_ar: s })),
  }),
  documents: z.array(z.object({ name: s, name_ar: s })),
  clarifications: z.array(
    z.object({ id: s, date: officeDate, question: s, question_ar: s, answer: s, answer_ar: s }),
  ),
  contract_set: z.array(z.object({ name: s, name_ar: s, ref: s, revision: s })),
  construction: z.array(step),
});
export type StagesData = z.infer<typeof stagesSchema>;

export const priceSchema = z.object({ price_aed: n });

export const estimateSchema = z.object({
  date: officeDate,
  by: s,
  lines: z.array(z.object({ item: s, item_ar: s, amount_aed: n })),
});
export type Estimate = z.infer<typeof estimateSchema>;

export const evaluationSchema = z.object({
  technical_weight: n,
  commercial_weight: n,
  recommendation: z.object({ date: officeDate, note: s, note_ar: s }),
  bidders: z.array(
    z.object({
      id: s,
      name: s,
      status: z.enum(['awarded', 'evaluated']),
      price_aed: n,
      programme_months: n,
      technical_score: n,
      commercial_score: n,
      total_score: n,
      rank: n,
      note: s,
      note_ar: s,
    }),
  ),
  invited: z.array(
    z.object({ name: s, answer: z.enum(['bid', 'not_qualified', 'declined', 'no_answer']) }),
  ),
  opening: z.object({ date: openingDate, present: z.array(s), present_ar: z.array(s) }),
  criteria: z.array(z.object({ name: s, name_ar: s, weight: n, scores: scoresByBid })),
  bill: z.array(z.object({ item: s, item_ar: s, prices: scoresByBid })),
});
export type EvaluationData = z.infer<typeof evaluationSchema>;
