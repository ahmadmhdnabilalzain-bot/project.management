import { z } from 'zod';
import { PARTY_TYPES } from '../tenancy/party-catalogue.js';

/**
 * What a report profile may lay out (design `progress-report-formats.md` §2). A profile names only
 * these, so it cannot ask for a field the platform does not know whether it holds.
 */
export const REPORT_FIELDS = [
  'project.name',
  'project.code',
  'project.parties',
  'project.licence_numbers',
  'project.plot_number',
  'project.area',
  'project.permit_reference',
  'project.registration_reference',
  'report.number',
  'report.period',
  'report.data_date',
  'report.snapshot_hash',
  'summary.overall',
  'summary.planned',
  'packages',
  'series',
  'milestones',
  'daily_report',
  'delays',
  'photos',
  'inspections',
] as const;
export type ReportField = (typeof REPORT_FIELDS)[number];

export const VERIFICATION_STATUSES = ['verified', 'template_pending'] as const;

export const missingFieldSchema = z.strictObject({
  field: z.enum(REPORT_FIELDS),
  /** The report cannot be issued without it (AC-17). */
  required: z.boolean(),
});
export type MissingField = z.infer<typeof missingFieldSchema>;

/** The project and the appointed companies as they were named when the report was sealed. */
export const snapshotIdentitySchema = z.strictObject({
  project: z.strictObject({
    name: z.string(),
    code: z.string().nullable(),
    /** Absent from a report sealed before a project could hold them (M04-9a). */
    plotNumber: z.string().nullable().optional(),
    area: z.string().nullable().optional(),
    permitReference: z.string().nullable().optional(),
    registrationReference: z.string().nullable().optional(),
  }),
  parties: z.array(
    z.strictObject({
      organisationId: z.uuid(),
      partyType: z.enum(PARTY_TYPES),
      nameEn: z.string(),
      nameAr: z.string().nullable(),
      tradeLicenceNo: z.string().nullable(),
    }),
  ),
});
export type SnapshotIdentity = z.infer<typeof snapshotIdentitySchema>;
