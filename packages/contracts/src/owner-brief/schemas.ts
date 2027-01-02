import { z } from 'zod';
import { BLOCKER_CAUSE_CLASSES, BLOCKER_IMPACT_LEVELS } from '../blockers/constants.js';
import { progressFiguresSchema } from '../progress/schemas.js';
import { BRIEF_PARAMETERS, BRIEF_SECTION_STATUSES } from './values.js';

const { topN, lookAheadDays } = BRIEF_PARAMETERS;

export const ownerBriefQuerySchema = z.strictObject({
  topN: z.coerce.number().int().min(topN.min).max(topN.max).default(topN.default),
  lookAheadDays: z.coerce
    .number()
    .pipe(z.literal(lookAheadDays.allowed))
    .default(lookAheadDays.default),
});
export type OwnerBriefQuery = z.infer<typeof ownerBriefQuerySchema>;

const count = z.number().int().min(0);
const instant = z.iso.datetime({ offset: true });

export const briefProgressSchema = progressFiguresSchema;

/** One row per cause. There is no total: concurrent causes overlap in time (design 7.4). */
export const briefDelaysSchema = z.object({
  causes: z.array(
    z.object({
      causeClass: z.enum(BLOCKER_CAUSE_CLASSES).exclude(['neutral']),
      open: count,
      late: count,
    }),
  ),
});

const company = z.object({ nameEn: z.string(), nameAr: z.string().nullable() });

export const briefIssuesSchema = z.object({
  totalOpen: count,
  items: z.array(
    z.object({
      id: z.uuid(),
      ref: z.string(),
      titleEn: z.string().nullable(),
      titleAr: z.string().nullable(),
      blockedOrg: company,
      blockingOrg: company,
      impactLevel: z.enum(BLOCKER_IMPACT_LEVELS),
      neededBy: z.iso.date(),
      daysLate: count,
    }),
  ),
});

export const briefInspectionsSchema = z.object({
  total: count,
  items: z.array(
    z.object({
      id: z.uuid(),
      ref: z.string(),
      disciplineCode: z.string(),
      scheduledFor: instant,
    }),
  ),
});

const section = <Id extends string, Body extends z.ZodType>(id: Id, body: Body) =>
  z.object({
    id: z.literal(id),
    widgetId: z.string(),
    status: z.enum(BRIEF_SECTION_STATUSES),
    computedAt: instant,
    /** `null` unless the status is `ok`. */
    body: body.nullable(),
  });

export const briefSectionSchema = z.discriminatedUnion('id', [
  section('progress', briefProgressSchema),
  section('delays_by_cause', briefDelaysSchema),
  section('current_issues', briefIssuesSchema),
  section('upcoming_inspections', briefInspectionsSchema),
]);
export type BriefSection = z.infer<typeof briefSectionSchema>;

export const ownerBriefSchema = z.object({
  projectId: z.uuid(),
  /** Monday of the week before, and the instant of reading: both for `Asia/Dubai`. */
  periodFrom: z.iso.date(),
  periodTo: instant,
  /** The brief holds only what the reader may see, and says so. */
  scope: z.literal('visible_to_you'),
  sections: z.array(briefSectionSchema),
});
export type OwnerBrief = z.infer<typeof ownerBriefSchema>;
export type BriefProgress = z.infer<typeof briefProgressSchema>;
export type BriefDelays = z.infer<typeof briefDelaysSchema>;
export type BriefIssues = z.infer<typeof briefIssuesSchema>;
export type BriefInspections = z.infer<typeof briefInspectionsSchema>;
