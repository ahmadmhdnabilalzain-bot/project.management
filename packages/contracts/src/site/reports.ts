import { z } from 'zod';
import { disciplineCode } from '../blockers/raise.js';
import { scanForMoney } from '../money-guard/scan.js';
import { moneyFreeText } from '../money-guard/zod.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../routes.js';
import { LIST_CURSOR_MAX } from '../route-contract.js';
import { WEATHER_EVENTS, WEATHER_LIMITS } from './limits.js';
import { dsrAmendmentSchema } from './report-amendments.js';
import { dsrNoteSchema } from './report-notes.js';
import { dsrVisitorSchema } from './report-visitors.js';
import { dsrBlockerLinkSchema } from './report-blocker-links.js';
import { dsrHindranceSchema } from './report-hindrances.js';
import {
  DSR_EQUIPMENT_STATUSES,
  DSR_MANPOWER_SOURCES,
  DSR_SECTION_STATUSES,
  DSR_SITE_STATUSES,
  DSR_STATUSES,
  DSR_WEATHER_BASES,
  HOURS_OVER_DAY,
  isWithinDay,
  MAX_DSR_EQUIPMENT_QUANTITY,
  MAX_DSR_TEXT_LENGTH,
  PLANT_CATEGORIES,
} from './report-values.js';

const words = moneyFreeText(z.string().trim().min(1).max(MAX_DSR_TEXT_LENGTH));
const lang = z.enum(['en', 'ar']);
const siteTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const stamp = z.iso.datetime();
const measure = ({ min, max }: { readonly min: number; readonly max: number }) =>
  z.number().min(min).max(max).nullable();

export const dsrWeatherSchema = z.object({
  basis: z.enum(DSR_WEATHER_BASES),
  minTempC: z.number().nullable(),
  maxTempC: z.number().nullable(),
  maxHumidityPct: z.number().nullable(),
  maxWindKmh: z.number().nullable(),
  rainMm: z.number().nullable(),
  events: z.array(z.enum(WEATHER_EVENTS)),
  observationCount: z.number().int(),
  stationId: z.string().nullable(),
  distanceToSiteM: z.number().int().nullable(),
  overrideReason: z.string().nullable(),
  capturedAt: stamp,
});

export const dsrWorkLineSchema = z.object({
  id: z.uuid(),
  clientId: z.uuid().nullable(),
  wbsNodeId: z.uuid().nullable(),
  workTypeText: z.string().nullable(),
  locationId: z.uuid(),
  disciplineCode: z.string().nullable(),
  description: z.string(),
  lang,
  quantityDone: z.number().nullable(),
  uom: z.string().nullable(),
  rowVersion: z.number().int(),
});

export const dsrEquipmentLineSchema = z.object({
  id: z.uuid(),
  clientId: z.uuid().nullable(),
  plantCategory: z.enum(PLANT_CATEGORIES),
  quantity: z.number().int(),
  status: z.enum(DSR_EQUIPMENT_STATUSES),
  hoursWorking: z.number(),
  hoursIdle: z.number(),
  hoursBreakdown: z.number(),
  rowVersion: z.number().int(),
});

export const dsrEvidenceSchema = z.object({
  id: z.uuid(),
  attachmentId: z.uuid(),
  workLineId: z.uuid().nullable(),
  capturedAtDevice: stamp.nullable(),
  /** Taken with no signal: the device's clock is all that says when. */
  queuedOffline: z.boolean(),
  createdAt: stamp,
});

export const dsrSectionSchema = z.object({
  id: z.uuid(),
  organisationId: z.uuid(),
  isCompilerSection: z.boolean(),
  status: z.enum(DSR_SECTION_STATUSES),
  noActivity: z.boolean(),
  /** Set while the compiling company reports without this section. */
  notReporting: z.object({ reason: z.string(), markedBy: z.uuid() }).nullable(),
  summaryText: z.string().nullable(),
  lang,
  submittedAt: stamp.nullable(),
  rowVersion: z.number().int(),
  workLines: z.array(dsrWorkLineSchema),
  equipmentLines: z.array(dsrEquipmentLineSchema),
  hindrances: z.array(dsrHindranceSchema),
  notes: z.array(dsrNoteSchema),
  visitors: z.array(dsrVisitorSchema),
  blockerLinks: z.array(dsrBlockerLinkSchema),
  evidence: z.array(dsrEvidenceSchema),
});

const typedManpowerLine = z.strictObject({
  tradeCode: moneyFreeText(z.string().trim().min(1).max(40)),
  headcount: z.number().int().min(1).max(100_000),
});

export const dsrSummarySchema = z.object({
  id: z.uuid(),
  ref: z.string(),
  organisationId: z.uuid(),
  reportDate: z.iso.date(),
  locationId: z.uuid().nullable(),
  status: z.enum(DSR_STATUSES),
  siteStatus: z.enum(DSR_SITE_STATUSES).nullable(),
  lateEntry: z.boolean(),
  submissionNo: z.number().int(),
  submittedAt: stamp.nullable(),
  countersignedAt: stamp.nullable(),
  rowVersion: z.number().int(),
});

export const dsrSchema = dsrSummarySchema.extend({
  stopReason: z.string().nullable(),
  workingHoursStart: siteTime.nullable(),
  workingHoursEnd: siteTime.nullable(),
  summaryText: z.string().nullable(),
  lang,
  lateReason: z.string().nullable(),
  lockDueAt: stamp.nullable(),
  lockedAt: stamp.nullable(),
  lockedHash: z.string().nullable(),
  amendments: z.array(dsrAmendmentSchema),
  /**
   * The step that waits for the caller, decided by `POST workflow/steps/{stepId}/decisions` with its
   * row version. Set by the read of one report; `null` in the answer to a change.
   */
  openStep: z.object({ stepId: z.uuid(), rowVersion: z.number().int() }).nullable(),
  weather: dsrWeatherSchema.nullable(),
  sections: z.array(dsrSectionSchema),
  /**
   * People on site when the report was last sent, by company and trade, as the headcount is
   * published: numbers only. A null company is "other employers", a null trade "other trades".
   */
  manpower: z.array(
    z.object({
      organisationId: z.uuid().nullable(),
      tradeCode: z.string().nullable(),
      headcount: z.number().int().positive(),
    }),
  ),
  /** Where those lines came from and when they were taken; null before the first sending. */
  manpowerSource: z.enum(DSR_MANPOWER_SOURCES).nullable(),
  manpowerCountedAt: stamp.nullable(),
  /** People were there whom the small-count rule leaves out of the lines. */
  manpowerIncomplete: z.boolean(),
  /** The numbers typed for a day the gate recorded nobody. */
  typedManpower: z.array(typedManpowerLine),
});

export const ensureDsrRequestSchema = z.strictObject({
  locationId: z.uuid().nullish(),
  /** Needed for a day older than the project's backfill window. */
  lateReason: words.nullish(),
});

/** Most of each that one report takes, over all its sections. */
export const DSR_LIMITS = { workLines: 1_000, equipmentLines: 200, files: 500 } as const;

/** Most reports one page holds. */
export const DSR_LIST_PAGE = 200;

export const listDsrQuerySchema = z
  .strictObject({
    from: z.iso.date(),
    to: z.iso.date(),
    limit: z.coerce.number().int().min(1).max(DSR_LIST_PAGE).default(DSR_LIST_PAGE),
    cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
  })
  .refine(({ from, to }) => from <= to && Date.parse(to) - Date.parse(from) <= 92 * 86_400_000, {
    error: 'Ask for at most 93 days, from before to.',
    path: ['to'],
  });

export const updateDsrRequestSchema = z
  .strictObject({
    siteStatus: z.enum(DSR_SITE_STATUSES).nullable(),
    stopReason: words.nullable(),
    workingHoursStart: siteTime.nullable(),
    workingHoursEnd: siteTime.nullable(),
    summaryText: words.nullable(),
    lang,
    lateReason: words,
    typedManpower: z
      .array(typedManpowerLine)
      .max(100)
      .refine((lines) => new Set(lines.map((line) => line.tradeCode)).size === lines.length, {
        error: 'One number for each trade.',
      }),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, { error: 'Change at least one field.' });

/** Typed weather for the report. Without a body the day's entry or the station's readings are used. */
export const putDsrWeatherRequestSchema = z.strictObject({
  typed: z
    .strictObject({
      minTempC: measure(WEATHER_LIMITS.temperatureC),
      maxTempC: measure(WEATHER_LIMITS.temperatureC),
      maxHumidityPct: measure(WEATHER_LIMITS.humidityPct),
      maxWindKmh: measure(WEATHER_LIMITS.windSpeedKmh),
      rainMm: measure(WEATHER_LIMITS.rainMm),
      events: z.array(z.enum(WEATHER_EVENTS)).max(WEATHER_EVENTS.length),
      reason: words,
    })
    .nullish(),
});

export const openDsrSectionRequestSchema = z.strictObject({ organisationId: z.uuid() });

export const markDsrNotReportingRequestSchema = z.strictObject({
  organisationId: z.uuid(),
  reason: words,
});
export type MarkDsrNotReportingRequest = z.infer<typeof markDsrNotReportingRequestSchema>;

export const updateDsrSectionRequestSchema = z
  .strictObject({ noActivity: z.boolean(), summaryText: words.nullable(), lang })
  .partial()
  .refine((body) => Object.keys(body).length > 0, { error: 'Change at least one field.' });

const workLineFields = {
  wbsNodeId: z.uuid().nullish(),
  workTypeText: moneyFreeText(z.string().trim().min(1).max(200)).nullish(),
  locationId: z.uuid(),
  /** The trade discipline of the work. A person limited to disciplines has to name one of theirs. */
  disciplineCode: moneyFreeText(disciplineCode.max(32)).nullish(),
  description: words,
  lang: lang.default('en'),
  quantityDone: z.number().min(0).max(99_999_999_999).nullish(),
  uom: moneyFreeText(z.string().trim().min(1).max(20)).nullish(),
};

/** Each field is guarded alone; together they could still say a price (`5000` and `AED`). */
const isNoPrice = (
  {
    quantityDone,
    uom,
  }: { quantityDone?: number | null | undefined; uom?: string | null | undefined },
  context: z.RefinementCtx,
): void => {
  if (quantityDone === null || quantityDone === undefined || !uom) return;
  if (!scanForMoney(`${String(quantityDone)} ${uom}`).clean) {
    context.addIssue({ code: 'custom', path: ['uom'], message: 'A unit of work, not of money.' });
  }
};

export const addDsrWorkLineRequestSchema = z
  .strictObject({ clientId: z.uuid().optional(), ...workLineFields })
  .superRefine(isNoPrice);

export const updateDsrWorkLineRequestSchema = z.strictObject(workLineFields).superRefine(isNoPrice);

/** Hours of all the machines of the line together, to one decimal. */
const hours = z.number().min(0).max(24_000).multipleOf(0.1).default(0);

const equipmentLineFields = {
  plantCategory: z.enum(PLANT_CATEGORIES),
  quantity: z.number().int().min(1).max(MAX_DSR_EQUIPMENT_QUANTITY),
  status: z.enum(DSR_EQUIPMENT_STATUSES),
  hoursWorking: hours,
  hoursIdle: hours,
  hoursBreakdown: hours,
};

/** A machine has no more than the 24 hours of the day. */
const hasRealHours = (
  line: { quantity: number; hoursWorking: number; hoursIdle: number; hoursBreakdown: number },
  context: z.RefinementCtx,
): void => {
  if (!isWithinDay(line)) {
    context.addIssue({ code: 'custom', path: ['quantity'], message: HOURS_OVER_DAY });
  }
};

export const addDsrEquipmentLineRequestSchema = z
  .strictObject({ clientId: z.uuid().optional(), ...equipmentLineFields })
  .superRefine(hasRealHours);

export const updateDsrEquipmentLineRequestSchema = z
  .strictObject(equipmentLineFields)
  .superRefine(hasRealHours);

export const addDsrEvidenceRequestSchema = z.strictObject({
  attachmentId: z.uuid(),
  workLineId: z.uuid().nullish(),
  capturedAtDevice: stamp.nullish(),
  queuedOffline: z.boolean().default(false),
});

export type Dsr = z.infer<typeof dsrSchema>;
export type DsrSummary = z.infer<typeof dsrSummarySchema>;
export type DsrSection = z.infer<typeof dsrSectionSchema>;
export type EnsureDsrRequest = z.infer<typeof ensureDsrRequestSchema>;
export type ListDsrQuery = z.infer<typeof listDsrQuerySchema>;
export type UpdateDsrRequest = z.infer<typeof updateDsrRequestSchema>;
export type PutDsrWeatherRequest = z.infer<typeof putDsrWeatherRequestSchema>;
export type OpenDsrSectionRequest = z.infer<typeof openDsrSectionRequestSchema>;
export type UpdateDsrSectionRequest = z.infer<typeof updateDsrSectionRequestSchema>;
export type AddDsrWorkLineRequest = z.infer<typeof addDsrWorkLineRequestSchema>;
export type UpdateDsrWorkLineRequest = z.infer<typeof updateDsrWorkLineRequestSchema>;
export type AddDsrEquipmentLineRequest = z.infer<typeof addDsrEquipmentLineRequestSchema>;
export type UpdateDsrEquipmentLineRequest = z.infer<typeof updateDsrEquipmentLineRequestSchema>;
export type AddDsrEvidenceRequest = z.infer<typeof addDsrEvidenceRequestSchema>;

const REPORTS = '/v1/projects/{projectId}/daily-reports';
const SECTIONS = '/v1/projects/{projectId}/dsr-sections/{sectionId}';
const report = (description: string) => ({ description, schema: dsrSchema });
const problem = (description: string) => ({
  description,
  contentType: PROBLEM_CONTENT_TYPE,
  schema: problemDetailsSchema,
});
const tags = ['site'];

export const DSR_COMPLIANCE_STATES = ['sent', 'returned', 'due', 'missing'] as const;
/** Two months and a day, so that any two calendar months can be asked for at once. */
export const MAX_DSR_COMPLIANCE_DAYS = 62;

export const dsrComplianceQuerySchema = z
  .strictObject({ from: z.iso.date(), to: z.iso.date() })
  .refine(
    ({ from, to }) => {
      const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
      return days >= 0 && days < MAX_DSR_COMPLIANCE_DAYS;
    },
    { path: ['to'], message: `a period holds 1 to ${MAX_DSR_COMPLIANCE_DAYS} days` },
  );

const dsrComplianceDaySchema = z.object({
  date: z.iso.date(),
  state: z.enum(DSR_COMPLIANCE_STATES),
  lateEntry: z.boolean(),
});

export const dsrComplianceResponseSchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  companies: z.array(
    z.object({
      organisationId: z.uuid(),
      missing: z.number().int().min(0),
      days: z.array(dsrComplianceDaySchema),
    }),
  ),
});

export type DsrComplianceQuery = z.infer<typeof dsrComplianceQuerySchema>;
export type DsrComplianceDay = z.infer<typeof dsrComplianceDaySchema>;
export type DsrComplianceResponse = z.infer<typeof dsrComplianceResponseSchema>;

export const dsrComplianceRoute = defineRoute({
  operationId: 'getDailyReportCompliance',
  method: 'get',
  path: `${REPORTS}/compliance`,
  summary: 'Working days of a period, per company that reports, with and without its report',
  tags,
  responses: {
    200: { description: 'One calendar per company.', schema: dsrComplianceResponseSchema },
  },
});

export const listDsrRoute = defineRoute({
  operationId: 'listDailyReports',
  method: 'get',
  path: REPORTS,
  summary: 'Daily site reports of a period, newest day first. Another company sees no draft',
  tags,
  responses: {
    200: {
      description: 'One page of the reports; `nextCursor` is null on the last.',
      schema: z.object({ items: z.array(dsrSummarySchema), nextCursor: z.string().nullable() }),
    },
  },
});

export const getDsrRoute = defineRoute({
  operationId: 'getDailyReport',
  method: 'get',
  path: `${REPORTS}/{reportId}`,
  summary: 'One daily report with its weather, sections, work and evidence',
  tags,
  responses: { 200: report('The report.'), 404: problem('No such report for this caller.') },
});

export const ensureDsrRoute = defineRoute({
  operationId: 'ensureDailyReport',
  method: 'put',
  path: `${REPORTS}/by-key/{reportDate}`,
  summary: "Open the caller's company's report of a day: made once, then returned",
  tags,
  responses: { 200: report('The report that was there.'), 201: report('The new report.') },
});

export const updateDsrRoute = defineRoute({
  operationId: 'updateDailyReport',
  method: 'patch',
  path: `${REPORTS}/{reportId}`,
  summary: 'Change the header of a report that is still open (If-Match)',
  tags,
  responses: { 200: report('The report.'), 404: problem('No such report for this caller.') },
});

export const putDsrWeatherRoute = defineRoute({
  operationId: 'putDailyReportWeather',
  method: 'put',
  path: `${REPORTS}/{reportId}/weather`,
  summary: "Record the report day's weather, typed or taken from the day's records",
  tags,
  responses: { 200: report('The report.'), 404: problem('No such report for this caller.') },
});

export const openDsrSectionRoute = defineRoute({
  operationId: 'openDailyReportSection',
  method: 'post',
  path: `${REPORTS}/{reportId}/sections`,
  summary: "Open a company's section on an open report; once per company",
  tags,
  responses: { 200: report('The section was there.'), 201: report('The section is open.') },
});

export const markDsrNotReportingRoute = defineRoute({
  operationId: 'markDailyReportSectionNotReporting',
  method: 'post',
  path: `${REPORTS}/{reportId}/sections/not-reporting`,
  summary: 'The compiling company reports without a company that has not handed in',
  tags,
  responses: { 200: report('The report.'), 404: problem('No such report for this caller.') },
});

export const updateDsrSectionRoute = defineRoute({
  operationId: 'updateDailyReportSection',
  method: 'patch',
  path: SECTIONS,
  summary: "Change one's own open section (If-Match)",
  tags,
  responses: { 200: report('The report.'), 404: problem('No such report for this caller.') },
});

export const submitDsrSectionRoute = defineRoute({
  operationId: 'submitDailyReportSection',
  method: 'post',
  path: `${SECTIONS}/submit`,
  summary: "Hand one's own section to the compiling company (If-Match)",
  tags,
  responses: { 200: report('The report.'), 404: problem('No such report for this caller.') },
});

export const amendDsrRoute = defineRoute({
  operationId: 'amendDailyReport',
  method: 'post',
  path: `${REPORTS}/{reportId}/amendments`,
  summary: 'Correct a locked report; the locked values stay and the correction stands beside them',
  tags,
  responses: { 201: report('The report, with the amendment.') },
});

export const returnDsrSectionRoute = defineRoute({
  operationId: 'returnDailyReportSection',
  method: 'post',
  path: `${SECTIONS}/return`,
  summary: 'The compiling company sends a submitted section back (If-Match)',
  tags,
  responses: { 200: report('The report.'), 404: problem('No such report for this caller.') },
});

export const addDsrWorkLineRoute = defineRoute({
  operationId: 'addDailyReportWorkLine',
  method: 'post',
  path: `${SECTIONS}/work-lines`,
  summary: "Add a line of work to one's own open section; the same clientId adds it once",
  tags,
  responses: { 200: report('The line was there.'), 201: report('The line is added.') },
});

export const updateDsrWorkLineRoute = defineRoute({
  operationId: 'updateDailyReportWorkLine',
  method: 'put',
  path: `${SECTIONS}/work-lines/{lineId}`,
  summary: 'Rewrite a line of work (If-Match of the line)',
  tags,
  responses: { 200: report('The report.'), 404: problem('No such report for this caller.') },
});

export const removeDsrWorkLineRoute = defineRoute({
  operationId: 'removeDailyReportWorkLine',
  method: 'delete',
  path: `${SECTIONS}/work-lines/{lineId}`,
  summary: 'Remove a line from an open section (If-Match of the line)',
  tags,
  responses: { 200: report('The report.'), 404: problem('No such report for this caller.') },
});

export const addDsrEquipmentLineRoute = defineRoute({
  operationId: 'addDailyReportEquipmentLine',
  method: 'post',
  path: `${SECTIONS}/equipment-lines`,
  summary: "Add a line of equipment to one's own open section; the same clientId adds it once",
  tags,
  responses: { 200: report('The line was there.'), 201: report('The line is added.') },
});

export const updateDsrEquipmentLineRoute = defineRoute({
  operationId: 'updateDailyReportEquipmentLine',
  method: 'put',
  path: `${SECTIONS}/equipment-lines/{lineId}`,
  summary: 'Rewrite a line of equipment (If-Match of the line)',
  tags,
  responses: { 200: report('The report.'), 404: problem('No such report for this caller.') },
});

export const removeDsrEquipmentLineRoute = defineRoute({
  operationId: 'removeDailyReportEquipmentLine',
  method: 'delete',
  path: `${SECTIONS}/equipment-lines/{lineId}`,
  summary: 'Remove a line of equipment from an open section (If-Match of the line)',
  tags,
  responses: { 200: report('The report.'), 404: problem('No such report for this caller.') },
});

export const addDsrHindranceRoute = defineRoute({
  operationId: 'addDailyReportHindrance',
  method: 'post',
  path: `${SECTIONS}/hindrances`,
  summary: "Add a hindrance to one's own open section; the same clientId adds it once",
  tags,
  responses: { 200: report('It was there.'), 201: report('It is added.') },
});

export const updateDsrHindranceRoute = defineRoute({
  operationId: 'updateDailyReportHindrance',
  method: 'put',
  path: `${SECTIONS}/hindrances/{hindranceId}`,
  summary: 'Rewrite a hindrance (If-Match of the hindrance)',
  tags,
  responses: { 200: report('The report.'), 404: problem('No such report for this caller.') },
});

export const removeDsrHindranceRoute = defineRoute({
  operationId: 'removeDailyReportHindrance',
  method: 'delete',
  path: `${SECTIONS}/hindrances/{hindranceId}`,
  summary: 'Remove a hindrance from an open section (If-Match of the hindrance)',
  tags,
  responses: { 200: report('The report.'), 404: problem('No such report for this caller.') },
});

export const addDsrNoteRoute = defineRoute({
  operationId: 'addDailyReportNote',
  method: 'post',
  path: `${SECTIONS}/notes`,
  summary: "Add a note to one's own open section; the same clientId adds it once",
  tags,
  responses: { 200: report('It was there.'), 201: report('It is added.') },
});

export const updateDsrNoteRoute = defineRoute({
  operationId: 'updateDailyReportNote',
  method: 'put',
  path: `${SECTIONS}/notes/{noteId}`,
  summary: 'Rewrite a note (If-Match of the note)',
  tags,
  responses: { 200: report('The report.'), 404: problem('No such report for this caller.') },
});

export const removeDsrNoteRoute = defineRoute({
  operationId: 'removeDailyReportNote',
  method: 'delete',
  path: `${SECTIONS}/notes/{noteId}`,
  summary: 'Remove a note from an open section (If-Match of the note)',
  tags,
  responses: { 200: report('The report.'), 404: problem('No such report for this caller.') },
});

export const addDsrVisitorRoute = defineRoute({
  operationId: 'addDailyReportVisitor',
  method: 'post',
  path: `${SECTIONS}/visitors`,
  summary: "Record a visit in one's own open section; the same clientId records it once",
  tags,
  responses: { 200: report('It was there.'), 201: report('It is recorded.') },
});

export const updateDsrVisitorRoute = defineRoute({
  operationId: 'updateDailyReportVisitor',
  method: 'put',
  path: `${SECTIONS}/visitors/{visitorId}`,
  summary: 'Rewrite a visit (If-Match of the visit)',
  tags,
  responses: { 200: report('The report.'), 404: problem('No such report for this caller.') },
});

export const removeDsrVisitorRoute = defineRoute({
  operationId: 'removeDailyReportVisitor',
  method: 'delete',
  path: `${SECTIONS}/visitors/{visitorId}`,
  summary: 'Remove a visit from an open section (If-Match of the visit)',
  tags,
  responses: { 200: report('The report.'), 404: problem('No such report for this caller.') },
});

export const addDsrBlockerLinkRoute = defineRoute({
  operationId: 'addDailyReportBlockerLink',
  method: 'post',
  path: `${SECTIONS}/blocker-links`,
  summary: "Link a blocker met that day in one's own open section; the same clientId links it once",
  tags,
  responses: { 200: report('It was there.'), 201: report('It is recorded.') },
});

export const updateDsrBlockerLinkRoute = defineRoute({
  operationId: 'updateDailyReportBlockerLink',
  method: 'put',
  path: `${SECTIONS}/blocker-links/{linkId}`,
  summary: 'Rewrite what a link records (If-Match of the link)',
  tags,
  responses: { 200: report('The report.'), 404: problem('No such report for this caller.') },
});

export const removeDsrBlockerLinkRoute = defineRoute({
  operationId: 'removeDailyReportBlockerLink',
  method: 'delete',
  path: `${SECTIONS}/blocker-links/{linkId}`,
  summary: 'Remove a link from an open section (If-Match of the link)',
  tags,
  responses: { 200: report('The report.'), 404: problem('No such report for this caller.') },
});

export const addDsrEvidenceRoute = defineRoute({
  operationId: 'addDailyReportEvidence',
  method: 'post',
  path: `${SECTIONS}/evidence`,
  summary: 'Name an uploaded file of the section as evidence, with what it shows',
  tags,
  responses: { 200: report('It was there.'), 201: report('The evidence is recorded.') },
});

export const submitDsrRoute = defineRoute({
  operationId: 'submitDailyReport',
  method: 'post',
  path: `${REPORTS}/{reportId}/submit`,
  summary: "Send the report for the consultant's look (If-Match)",
  tags,
  responses: { 200: report('The report, sent.') },
});

export const DSR_ROUTES = [
  listDsrRoute,
  dsrComplianceRoute,
  getDsrRoute,
  ensureDsrRoute,
  updateDsrRoute,
  putDsrWeatherRoute,
  openDsrSectionRoute,
  markDsrNotReportingRoute,
  updateDsrSectionRoute,
  submitDsrSectionRoute,
  returnDsrSectionRoute,
  amendDsrRoute,
  addDsrWorkLineRoute,
  updateDsrWorkLineRoute,
  removeDsrWorkLineRoute,
  addDsrEquipmentLineRoute,
  updateDsrEquipmentLineRoute,
  removeDsrEquipmentLineRoute,
  addDsrHindranceRoute,
  updateDsrHindranceRoute,
  removeDsrHindranceRoute,
  addDsrNoteRoute,
  updateDsrNoteRoute,
  removeDsrNoteRoute,
  addDsrVisitorRoute,
  updateDsrVisitorRoute,
  removeDsrVisitorRoute,
  addDsrBlockerLinkRoute,
  updateDsrBlockerLinkRoute,
  removeDsrBlockerLinkRoute,
  addDsrEvidenceRoute,
  submitDsrRoute,
] as const;
