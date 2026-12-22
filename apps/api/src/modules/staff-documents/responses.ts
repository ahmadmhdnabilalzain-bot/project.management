import type { DocumentTypeResponse, RequirementResponse } from './staff-documents.contract.js';
import type { documentRequirements, documentTypes } from './staff-documents.schema.js';

/** Rows as the routes answer them, and as the audit log hashes them, whoever wrote the row. */

export type RequirementRow = typeof documentRequirements.$inferSelect;
export type TypeRow = typeof documentTypes.$inferSelect;

export const requirementResponse = (row: RequirementRow): RequirementResponse => ({
  id: row.id,
  staffRoleId: row.staffRoleId,
  documentTypeId: row.documentTypeId,
  origin: row.origin as RequirementResponse['origin'],
  severity: row.severity as RequirementResponse['severity'],
  basis: row.basis as RequirementResponse['basis'],
  emirateProfile: row.emirateProfile as RequirementResponse['emirateProfile'],
  appliesToRegime: row.appliesToRegime as RequirementResponse['appliesToRegime'],
  active: row.active,
  sourceRef: row.sourceRef,
  note: row.note,
  rowVersion: row.rowVersion,
});

export const documentTypeResponse = (row: TypeRow): DocumentTypeResponse => ({
  id: row.id,
  code: row.code,
  nameEn: row.nameEn,
  nameAr: row.nameAr,
  origin: row.origin as DocumentTypeResponse['origin'],
  subjectKind: row.subjectKind as DocumentTypeResponse['subjectKind'],
  domain: row.domain as DocumentTypeResponse['domain'],
  statusCategory: row.statusCategory as DocumentTypeResponse['statusCategory'],
  sensitivity: row.sensitivity as DocumentTypeResponse['sensitivity'],
  health: row.health,
  hasNumber: row.hasNumber,
  numberRequired: row.numberRequired,
  hasExpiry: row.hasExpiry,
  expirySource: row.expirySource,
  externalOwner: row.externalOwner,
  defaultAlertOffsetsDays: row.defaultAlertOffsetsDays,
  alertAudience: row.alertAudience,
  emirateProfile: row.emirateProfile as DocumentTypeResponse['emirateProfile'],
  legalBasis: row.legalBasis as DocumentTypeResponse['legalBasis'],
  sourceRef: row.sourceRef,
  active: row.active,
  rowVersion: row.rowVersion,
});
