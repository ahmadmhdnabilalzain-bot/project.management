import { eq } from 'drizzle-orm';
import type { Database } from '../../platform/database/database.js';
import { participants } from '../../platform/database/schema/participants.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { companyDocuments } from './company-document.schema.js';
import { DEMO_COMPANY_DOCUMENTS, type DemoCompanyDocument } from './demo-company-documents.js';
import { documentTypes } from './staff-documents.schema.js';

export interface DemoCompanyDocumentsContext {
  readonly tenantId: string;
  readonly projectId: string;
  /** Holds the documents of every record-only company. */
  readonly mainContractorOrgId: string;
  /** Demo company reference (`dom-quillon-hvac`) to organisation id. */
  readonly organisationIds: ReadonlyMap<string, string>;
  /** `YYYY-MM-DD`, the day every expiry is counted from. */
  readonly cloneDate: string;
  /** The demo user recorded as having entered the documents. */
  readonly actorUserId: string;
}

/**
 * Puts the demo company documents in, submitted. It runs as the application role, one scoped
 * transaction per holder, so the same policies and triggers apply as for a user. A company that
 * already has documents is left alone, so running it again adds nothing. The staff-document
 * catalogue must be seeded first.
 */
export async function seedDemoCompanyDocuments(
  database: Pick<Database, 'withTenant' | 'withScope'>,
  context: DemoCompanyDocumentsContext,
): Promise<void> {
  const { tenantId } = context;
  const plan = await database.withTenant(tenantId, (transaction) =>
    planDocuments(transaction, context),
  );
  for (const [partyOrgId, companies] of Map.groupBy(plan.companies, (company) => company.holder)) {
    await database.withScope({ tenantId, partyOrgId }, async (transaction) => {
      for (const company of companies) {
        await seedCompany(transaction, context, company, plan.types);
      }
    });
  }
}

interface Company {
  readonly companyOrgId: string;
  readonly holder: string;
  readonly documents: readonly DemoCompanyDocument[];
}

type Types = ReadonlyMap<string, { readonly id: string; readonly expirySource: string }>;

/** Who holds each demo company's documents, and the types. Reads tenant-wide rows only. */
async function planDocuments(
  transaction: TenantTransaction,
  context: DemoCompanyDocumentsContext,
): Promise<{ companies: Company[]; types: Types }> {
  const typeRows = await transaction
    .select({
      id: documentTypes.id,
      code: documentTypes.code,
      expirySource: documentTypes.expirySource,
    })
    .from(documentTypes);
  const companies: Company[] = [];
  for (const [reference, documents] of Map.groupBy(DEMO_COMPANY_DOCUMENTS, ([ref]) => ref)) {
    const companyOrgId = required(context.organisationIds, reference, 'organisation');
    const holder = (await isRecordOnly(transaction, context.projectId, companyOrgId))
      ? context.mainContractorOrgId
      : companyOrgId;
    companies.push({ companyOrgId, holder, documents });
  }
  return { companies, types: new Map(typeRows.map((row) => [row.code, row])) };
}

async function isRecordOnly(
  transaction: TenantTransaction,
  projectId: string,
  organisationId: string,
): Promise<boolean> {
  const appointments = await transaction
    .select({ projectId: participants.projectId, accessMode: participants.accessMode })
    .from(participants)
    .where(eq(participants.organisationId, organisationId));
  const here = appointments.filter((row) => row.projectId === projectId);
  return here.length > 0 && here.every((row) => row.accessMode === 'record_only');
}

async function seedCompany(
  transaction: TenantTransaction,
  context: DemoCompanyDocumentsContext,
  { companyOrgId, holder, documents }: Company,
  types: Types,
): Promise<void> {
  const existing = await transaction
    .select({ id: companyDocuments.id })
    .from(companyDocuments)
    .where(eq(companyDocuments.companyOrgId, companyOrgId))
    .limit(1);
  if (existing.length > 0) return;

  const actor = context.actorUserId;
  for (const [, typeCode, referenceNo, expiryDay] of documents) {
    const type = required(types, typeCode, 'document type');
    const licence = type.expirySource === 'organisation_licence';
    const [row] = await transaction
      .insert(companyDocuments)
      .values({
        tenantId: context.tenantId,
        ownerOrgId: holder,
        companyOrgId,
        documentTypeId: type.id,
        expirySource: type.expirySource,
        referenceNo,
        // Issued a year before it runs out; the licence's own date lives on the company.
        issueDate: addDays(context.cloneDate, (licence ? 0 : expiryDay) - 365),
        expiryDate: licence ? null : addDays(context.cloneDate, expiryDay),
        isSynthetic: true,
        createdBy: actor,
        updatedBy: actor,
      })
      .returning({ id: companyDocuments.id });
    if (row === undefined) throw new Error('An insert returned no company document row.');
    await transaction
      .update(companyDocuments)
      .set({ state: 'submitted', submittedBy: actor })
      .where(eq(companyDocuments.id, row.id));
  }
}

function addDays(date: string, days: number): string {
  const moved = new Date(`${date}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
}

function required<T>(map: ReadonlyMap<string, T>, key: string, what: string): T {
  const value = map.get(key);
  if (value === undefined) throw new Error(`Demo company documents: no ${what} for ${key}.`);
  return value;
}
