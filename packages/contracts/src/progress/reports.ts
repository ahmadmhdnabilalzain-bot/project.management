import { z } from 'zod';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute, type ResponseContract } from '../route-contract.js';
import { milestoneSchema } from './milestones.js';
import {
  missingFieldSchema,
  snapshotIdentitySchema,
  VERIFICATION_STATUSES,
} from './report-profiles.js';

/**
 * Frozen progress reports (design `live-progress-report.md` §5, slice M04-7a). Percentages are
 * basis points and no field holds an amount of money.
 */

export const REPORT_PROFILES = ['generic.developer_monthly', 'dxb.dm.periodic_inspection'] as const;
export const REPORT_STATES = ['Frozen'] as const;

/** One list holds them all, so a project may not have more. */
export const MAX_PROGRESS_REPORTS = 500;

/** The claim layer's own version: a field addition keeps it, a removal raises it. */
export const SNAPSHOT_SCHEMA = 'pm.progress_snapshot.v1';

const day = z.iso.date();
const reportDay = day.refine((v) => v >= '2000-01-01' && v <= '2099-12-31', 'OUT_OF_RANGE');
const bp = z.number().int().nullable();
const digest = z.string().regex(/^[0-9a-f]{64}$/);

export const freezeProgressSchema = z
  .strictObject({
    profileKeys: z
      .array(z.enum(REPORT_PROFILES))
      .min(1)
      .max(REPORT_PROFILES.length)
      .refine((keys) => new Set(keys).size === keys.length, 'DUPLICATE'),
    periodStart: reportDay,
    /** The last day the report covers. Not after today, on the clock of Dubai. */
    dataDate: reportDay,
  })
  .refine((body) => body.periodStart <= body.dataDate, {
    path: ['periodStart'],
    error: 'AFTER_DATA_DATE',
  });
export type FreezeProgress = z.infer<typeof freezeProgressSchema>;

export const progressReportSchema = z.strictObject({
  id: z.uuid(),
  number: z.string(),
  profileKey: z.enum(REPORT_PROFILES),
  /** The layout the report was sealed under, so a later export uses the same one (AC-19). */
  profileVersion: z.number().int().min(1),
  periodStart: day,
  periodEnd: day,
  state: z.enum(REPORT_STATES),
  cutoffAt: z.iso.datetime(),
  snapshotHash: digest,
  createdBy: z.uuid(),
  rowVersion: z.number().int().min(1),
});
export type ProgressReport = z.infer<typeof progressReportSchema>;

export const progressReportListSchema = z.strictObject({
  data: z.array(progressReportSchema).max(MAX_PROGRESS_REPORTS),
});
export type ProgressReportList = z.infer<typeof progressReportListSchema>;

export const frozenReportsSchema = z.strictObject({
  data: z.array(progressReportSchema).min(1),
  /** The reports of one freeze share one snapshot; this is its row version for the `ETag`. */
  rowVersion: z.literal(1),
});
export type FrozenReports = z.infer<typeof frozenReportsSchema>;

export const snapshotNodeSchema = z.strictObject({
  wbsNodeId: z.uuid(),
  parentId: z.uuid().nullable(),
  /** Codes from the root, joined with `/`, as they were at the cut-off. */
  path: z.string(),
  code: z.string(),
  nameEn: z.string(),
  nameAr: z.string().nullable(),
  weightBp: z.number().int().nullable(),
  /** The effective weight in parts per billion, as a decimal string. Null above the leaves. */
  nano: z.string().regex(/^\d+$/).nullable(),
  method: z.string().nullable(),
  responsibleOrgId: z.uuid().nullable(),
  plannedBp: bp,
  claimedBp: bp,
  certifiedBp: bp,
});
export type SnapshotNode = z.infer<typeof snapshotNodeSchema>;

export const snapshotPointSchema = z.strictObject({
  /** The project root or a work package. */
  scopeNodeId: z.uuid(),
  weekEnding: day,
  plannedBp: bp,
  claimedBp: bp,
  certifiedBp: bp,
});
export type SnapshotPoint = z.infer<typeof snapshotPointSchema>;

/**
 * A section that is absent was not sealed. It must never be read or printed as "nothing to
 * report" (design §3.6 rule 3).
 */
export const snapshotSectionsSchema = z.strictObject({
  milestones: z.array(milestoneSchema),
  /**
   * The activities whose certified figure was decided after the data date. The report must say so
   * in a note wherever it shows that figure.
   */
  certifiedAfterDataDate: z.array(z.uuid()),
  /** Absent on a report sealed before identity was: it is never filled from today's data. */
  identity: snapshotIdentitySchema.optional(),
});
export type SnapshotSections = z.infer<typeof snapshotSectionsSchema>;

export const progressSnapshotSchema = z.strictObject({
  schema: z.literal(SNAPSHOT_SCHEMA),
  projectId: z.uuid(),
  dataDate: day,
  cutoffAt: z.iso.datetime(),
  weightSetVersion: z.number().int(),
  baselineVersion: z.number().int().nullable(),
  nodes: z.array(snapshotNodeSchema),
  points: z.array(snapshotPointSchema),
  sections: snapshotSectionsSchema,
});
export type ProgressSnapshot = z.infer<typeof progressSnapshotSchema>;

export const progressReportDetailSchema = progressReportSchema.extend({
  snapshot: progressSnapshotSchema,
  /** `template_pending`: every export says the format is not officially verified (AC-18). */
  verificationStatus: z.enum(VERIFICATION_STATUSES),
  missingFields: z.array(missingFieldSchema),
});
export type ProgressReportDetail = z.infer<typeof progressReportDetailSchema>;

const problem = (description: string): ResponseContract => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const readProblems = {
  400: problem('Bad query.'),
  401: problem('Authentication required.'),
  403: problem('The caller may not see this.'),
  404: problem('The project or the report does not exist for the caller.'),
};

const BASE = '/v1/projects/{projectId}/progress-reports';
const tags = ['progress'];

export const freezeProgressReportRoute = defineRoute({
  operationId: 'freezeProgressReport',
  method: 'post',
  path: BASE,
  summary: 'Freeze the progress up to a data date into a report per profile (`Idempotency-Key`)',
  tags,
  responses: {
    201: { description: 'The frozen reports.', schema: frozenReportsSchema },
    400: problem('Bad body or header.'),
    401: problem('Authentication required.'),
    403: problem('The caller may not freeze.'),
    404: problem('The project does not exist for the caller.'),
    409: problem('The same `Idempotency-Key` is still in progress.'),
    422: problem('A business rule refused the freeze; see `code`.'),
  },
});

export const listProgressReportsRoute = defineRoute({
  operationId: 'listProgressReports',
  method: 'get',
  path: BASE,
  summary: 'The progress reports of the project, newest first',
  tags,
  responses: {
    200: { description: 'The reports.', schema: progressReportListSchema },
    ...readProblems,
  },
});

export const getProgressReportRoute = defineRoute({
  operationId: 'getProgressReport',
  method: 'get',
  path: `${BASE}/{reportId}`,
  summary: 'A report and the data sealed in it',
  tags,
  responses: {
    200: { description: 'The report and its snapshot.', schema: progressReportDetailSchema },
    ...readProblems,
  },
});
