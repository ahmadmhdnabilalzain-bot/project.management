import type { ProCaseDetailResponse, ProCaseItemResponse, ProCaseResponse } from '@pm/contracts';
import { and, asc, eq, inArray, isNull, or, type SQL } from 'drizzle-orm';
import { organisations, users } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { type CompanyActor, mayCompany } from '../company-actor.js';
import { companyDocuments } from '../company-document.schema.js';
import { personNames } from '../person-names.js';
import { personDocuments, personRecords } from '../person.schema.js';
import { documentTypes } from '../staff-documents.schema.js';
import { LIVE_STATUSES } from './pro-case-rules.js';
import { proCaseEvents, proCaseItems, proCases } from './pro-case.schema.js';

export type ProCaseRow = typeof proCases.$inferSelect;

/** The company's own people who ask for renewals see every case; the PRO sees what is theirs. */
export const seesEveryCase = (actor: CompanyActor): boolean => mayCompany(actor, 'pro_case:assign');

/**
 * The case grant (design 6.4, "A10"): the PRO reaches the cases assigned to them, and the live
 * ones nobody has taken. Row security already holds every read to the company.
 */
export const reachableBy = (actor: CompanyActor): SQL | undefined =>
  seesEveryCase(actor)
    ? undefined
    : or(
        eq(proCases.assignedPro, actor.userId),
        and(isNull(proCases.assignedPro), inArray(proCases.status, [...LIVE_STATUSES])),
      );

async function userNames(
  tx: TenantTransaction,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const found = await tx
    .select({ id: users.id, name: users.displayName })
    .from(users)
    .where(inArray(users.id, [...new Set(ids)]));
  return new Map(found.map((user) => [user.id, user.name]));
}

async function companyNames(tx: TenantTransaction, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, { name: string; nameAr: string | null }>();
  const found = await tx
    .select({
      id: organisations.id,
      name: organisations.legalNameEn,
      nameAr: organisations.legalNameAr,
    })
    .from(organisations)
    .where(inArray(organisations.id, [...new Set(ids)]));
  return new Map(found.map(({ id, ...names }) => [id, names]));
}

export async function caseResponses(
  tx: TenantTransaction,
  rows: readonly ProCaseRow[],
): Promise<ProCaseResponse[]> {
  const ids = rows.flatMap((row) => (row.personId === null ? [] : [row.personId]));
  const people =
    ids.length === 0
      ? []
      : await tx.select().from(personRecords).where(inArray(personRecords.id, ids));
  const nameOf = await personNames(tx, people);
  const names = new Map(people.map((person) => [person.id, nameOf(person)]));
  const companies = await companyNames(
    tx,
    rows.map((row) => row.companyOrgId),
  );
  const pros = await userNames(
    tx,
    rows.flatMap((row) => row.assignedPro ?? []),
  );
  return rows.map((row) => ({
    id: row.id,
    subjectKind: row.subjectKind as ProCaseResponse['subjectKind'],
    personId: row.personId,
    personName: row.personId === null ? null : (names.get(row.personId) ?? null),
    companyOrganisationId: row.companyOrgId,
    companyName: companies.get(row.companyOrgId)?.name ?? '',
    companyNameAr: companies.get(row.companyOrgId)?.nameAr ?? null,
    requestedAction: row.requestedAction as ProCaseResponse['requestedAction'],
    status: row.status as ProCaseResponse['status'],
    targetDate: row.targetDate,
    assignedProUserId: row.assignedPro,
    assignedProName: row.assignedPro === null ? null : (pros.get(row.assignedPro) ?? null),
    initiatedByUserId: row.initiatedBy,
    createdAt: row.createdAt.toISOString(),
    closedAt: row.closedAt?.toISOString() ?? null,
    rowVersion: row.rowVersion,
  }));
}

export async function caseResponse(
  tx: TenantTransaction,
  row: ProCaseRow,
): Promise<ProCaseResponse> {
  const [response] = await caseResponses(tx, [row]);
  if (response === undefined) throw new Error('A case has no response.');
  return response;
}

/** What a case names now: a paper HR took off it is no longer there. */
export const namedBy = (caseId: string): SQL | undefined =>
  and(eq(proCaseItems.caseId, caseId), isNull(proCaseItems.removedAt));

/** The papers a case names, as the PRO may read them: a mask or a reference, never a number. */
export async function itemsOf(
  tx: TenantTransaction,
  caseId: string,
): Promise<ProCaseItemResponse[]> {
  const ofPeople = await tx
    .select({
      id: proCaseItems.id,
      role: proCaseItems.itemRole,
      documentId: personDocuments.id,
      typeCode: documentTypes.code,
      state: personDocuments.state,
      reference: personDocuments.numberMask,
      issueDate: personDocuments.issueDate,
      expiryDate: personDocuments.expiryDate,
    })
    .from(proCaseItems)
    .innerJoin(personDocuments, eq(personDocuments.id, proCaseItems.personDocumentId))
    .innerJoin(documentTypes, eq(documentTypes.id, personDocuments.documentTypeId))
    // A draft renewal that HR removed is gone from the case as well.
    .where(and(namedBy(caseId), isNull(personDocuments.deletedAt)))
    .orderBy(asc(proCaseItems.createdAt), asc(proCaseItems.id));
  const ofCompany = await tx
    .select({
      id: proCaseItems.id,
      role: proCaseItems.itemRole,
      documentId: companyDocuments.id,
      typeCode: documentTypes.code,
      state: companyDocuments.state,
      reference: companyDocuments.referenceNo,
      issueDate: companyDocuments.issueDate,
      expiryDate: companyDocuments.expiryDate,
    })
    .from(proCaseItems)
    .innerJoin(companyDocuments, eq(companyDocuments.id, proCaseItems.companyDocumentId))
    .innerJoin(documentTypes, eq(documentTypes.id, companyDocuments.documentTypeId))
    .where(and(namedBy(caseId), isNull(companyDocuments.deletedAt)))
    .orderBy(asc(proCaseItems.createdAt), asc(proCaseItems.id));
  return [...ofPeople, ...ofCompany].map((item) => ({
    ...item,
    role: item.role as ProCaseItemResponse['role'],
  }));
}

export async function caseDetail(
  tx: TenantTransaction,
  row: ProCaseRow,
  withItems: boolean,
): Promise<ProCaseDetailResponse> {
  const events = await tx
    .select()
    .from(proCaseEvents)
    .where(eq(proCaseEvents.caseId, row.id))
    .orderBy(asc(proCaseEvents.createdAt), asc(proCaseEvents.id));
  const typeIds = events.flatMap((event) => event.documentTypeId ?? []);
  const papers = new Map(
    typeIds.length === 0
      ? []
      : (
          await tx
            .select({
              id: documentTypes.id,
              nameEn: documentTypes.nameEn,
              nameAr: documentTypes.nameAr,
            })
            .from(documentTypes)
            .where(inArray(documentTypes.id, typeIds))
        ).map(({ id, ...names }) => [id, names]),
  );
  const actors = await userNames(
    tx,
    events.map((event) => event.actorUserId),
  );
  return {
    ...(await caseResponse(tx, row)),
    items: withItems ? await itemsOf(tx, row.id) : [],
    timeline: events.map((event) => ({
      kind: event.kind,
      toStatus: event.toStatus as ProCaseDetailResponse['status'] | null,
      actorUserId: event.actorUserId,
      actorName: actors.get(event.actorUserId) ?? '',
      note: event.note,
      paper: papers.get(event.documentTypeId ?? '') ?? null,
      createdAt: event.createdAt.toISOString(),
    })),
  };
}
