import { and, eq, isNull, type SQL } from 'drizzle-orm';
import { forbidden } from '../../platform/authz/authz-errors.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { type CompanyActor, mayCompany } from './company-actor.js';
import { type DocumentAction, documentAccess, type DocumentKind } from './document-access.js';
import type { PersonDocumentResponse } from './documents.contract.js';
import { personDocuments } from './person.schema.js';
import { notFound } from './staff-documents.errors.js';
import { documentTypes } from './staff-documents.schema.js';

export type DocumentRow = typeof personDocuments.$inferSelect;

export interface Found {
  readonly row: DocumentRow;
  readonly typeCode: string;
  readonly domain: string;
}

/** 404 for a document the caller may not know of, 403 for an action they may not take. */
export function assertMayDocument(
  actor: CompanyActor,
  kind: DocumentKind,
  action: DocumentAction,
): void {
  const access = documentAccess((permission) => mayCompany(actor, permission), kind, action);
  if (access === 'hidden') throw notFound();
  if (access === 'refused') throw forbidden();
}

/** What a route answers: the mask, never the number. */
export const responseOf = ({ row, typeCode, domain }: Found): PersonDocumentResponse => ({
  id: row.id,
  personId: row.personId,
  documentTypeId: row.documentTypeId,
  typeCode,
  domain: domain as PersonDocumentResponse['domain'],
  state: row.state as PersonDocumentResponse['state'],
  supersedesId: row.supersedesId,
  numberMask: row.numberMask,
  issuingBody: row.issuingBody,
  issueDate: row.issueDate,
  expiryDate: row.expiryDate,
  submittedAt: row.submittedAt?.toISOString() ?? null,
  rowVersion: row.rowVersion,
});

/** Documents with their type, removed drafts left out. Row security keeps it to the holder. */
export const selectDocuments = (tx: TenantTransaction, ...where: (SQL | undefined)[]) =>
  tx
    .select({ row: personDocuments, typeCode: documentTypes.code, domain: documentTypes.domain })
    .from(personDocuments)
    .innerJoin(documentTypes, eq(documentTypes.id, personDocuments.documentTypeId))
    .where(and(isNull(personDocuments.deletedAt), ...where));
