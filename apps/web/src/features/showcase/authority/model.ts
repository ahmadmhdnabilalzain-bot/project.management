/** The authority records as `data/*.yaml` holds them, with dates already counted from today. */
import { z } from 'zod';
import { dayFrom } from '../seed';

export const CATEGORIES = [
  'planning',
  'building',
  'structure',
  'civil_defence',
  'power_water',
  'drainage',
  'telecom',
  'roads',
  'crane',
  'night_work',
  'environment',
  'lift',
] as const;
export const STAGES = [
  'planning',
  'design',
  'permit',
  'construction',
  'testing',
  'completion',
] as const;
export type Stage = (typeof STAGES)[number];

const day = z.number().int().nullable();
const date = z.string().optional();
const bilingual = z.object({ en: z.string(), ar: z.string() });
const remark = bilingual.extend({
  owner: z.string(),
  due_day: z.number().int(),
  due_date: z.string(),
  status: z.enum(['open', 'closed']),
});
export type Remark = z.infer<typeof remark>;

const source = z.object({
  instrument: z.string(),
  article: z.string().nullable(),
  register: z.string().nullable(),
  official: z.boolean(),
});

const approval = z.object({
  id: z.string(),
  category: z.enum(CATEGORIES),
  stage: z.enum(STAGES),
  title: z.string(),
  title_ar: z.string(),
  authority: z.string(),
  obtained_by: z.string(),
  status: z.enum(['obtained', 'submitted', 'returned', 'not_started']),
  reference: z.string().nullable(),
  needed_day: z.number().int(),
  needed_date: z.string(),
  submitted_day: day,
  submitted_date: date,
  decided_day: day,
  decided_date: date,
  valid_until_day: day,
  valid_until_date: date,
  renewal: bilingual.nullable(),
  fee_status: z.enum(['paid', 'due', 'not_due']),
  fee_aed: z.number().nullable(),
  fee_paid_by: z.string(),
  needs: z.array(z.string()),
  drawings: z.array(z.string()),
  conditions: z.array(bilingual),
  comments: z.array(remark),
  source: source.nullable(),
});
export type Approval = z.infer<typeof approval>;

const inspection = z.object({
  id: z.string(),
  approval: z.string().nullable(),
  discipline: z.enum(CATEGORIES),
  title: z.string(),
  title_ar: z.string(),
  authority: z.string(),
  scheduled_day: z.number().int(),
  scheduled_date: z.string(),
  result: z.enum(['passed', 'failed', 'planned']),
  reinspection_of: z.string().nullable(),
  attendees: z.array(
    z.object({
      role: z.enum([
        'contractor_engineer',
        'supervision_inspector',
        'resident_engineer',
        'authority_officer',
      ]),
      company: z.string().nullable(),
    }),
  ),
  checklist: z.array(bilingual.extend({ result: z.enum(['ok', 'fail', 'pending']) })),
  remarks: z.array(remark),
  sketches: z.array(z.enum(['rebar', 'cover', 'damper', 'firestop', 'shoring', 'drain'])),
  follow_up: bilingual.extend({ kind: z.enum(['ncr', 'action']) }).nullable(),
  certificate: z.string().nullable(),
});

/** Authorities do not visit on a Saturday, a Sunday or on 1 January. */
function isDayOff(date: string): boolean {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return weekday === 0 || weekday === 6 || date.endsWith('-01-01');
}

/**
 * The data counts days from today, so a visit can land on a day off: it moves to the next working
 * day, on whatever day the demo is shown.
 */
function onWorkingDay<T extends { scheduled_day: number; scheduled_date: string }>(visit: T): T {
  let { scheduled_day, scheduled_date } = visit;
  while (isDayOff(scheduled_date)) {
    scheduled_day += 1;
    scheduled_date = dayFrom(scheduled_date, 1);
  }
  return { ...visit, scheduled_day, scheduled_date };
}
export type Inspection = z.infer<typeof inspection>;

/** Nothing was sent or answered on a day off: it falls back to the working day before. */
function pastWorkingDay<T extends { day: number | null; date: string | undefined }>(event: T): T {
  let { day, date } = event;
  while (day !== null && date !== undefined && isDayOff(date)) {
    day -= 1;
    date = dayFrom(date, -1);
  }
  return { ...event, day, date };
}

function onPastWorkingDays(record: Approval): Approval {
  const sent = pastWorkingDay({ day: record.submitted_day, date: record.submitted_date });
  const answered = pastWorkingDay({ day: record.decided_day, date: record.decided_date });
  return {
    ...record,
    submitted_day: sent.day,
    submitted_date: sent.date,
    decided_day: answered.day,
    decided_date: answered.date,
  };
}

const approvalsFile = z.object({
  authorities: z.array(z.object({ id: z.string(), name: z.string(), name_ar: z.string() })),
  approvals: z.array(approval.transform(onPastWorkingDays)),
});
const inspectionsFile = z.object({ inspections: z.array(inspection.transform(onWorkingDay)) });

export const parseApprovals = (value: unknown) => approvalsFile.parse(value);
export const parseInspections = (value: unknown) => inspectionsFile.parse(value);
