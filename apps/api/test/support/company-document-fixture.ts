import { eq } from 'drizzle-orm';
import { companyDocuments, documentTypes } from '../../src/platform/database/schema/index.js';
import { seedStaffDocumentCatalogue } from '../../src/modules/staff-documents/index.js';
import { Database } from '../../src/platform/database/database.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { startRosterFixture } from './roster-fixture.js';

/** The roster fixture plus the staff-document catalogue and the calls on `company_document`. */

export type CompanyDocumentFixture = Awaited<ReturnType<typeof startCompanyDocumentFixture>>;
export type NewCompanyDocument = typeof companyDocuments.$inferInsert;
export type CompanyDocumentChange = Partial<NewCompanyDocument>;

export const USER_ID = '00000000-0000-4000-8000-000000000001';

export async function startCompanyDocumentFixture() {
  const fixture = await startRosterFixture();
  const { admin, tenantId, database } = fixture;
  // The catalogue is seeded by provisioning, never by the runtime role.
  const provisioning = new Database(fixture.postgres.adminPool, 10_000, {
    requireRestrictedRole: false,
  });
  await provisioning.withTenant(tenantId, (transaction) =>
    seedStaffDocumentCatalogue(transaction, tenantId),
  );
  const types = new Map(
    (await admin.select().from(documentTypes).where(eq(documentTypes.tenantId, tenantId))).map(
      (type) => [type.code, type],
    ),
  );
  const typeId = (code: string): string => {
    const type = types.get(code);
    if (type === undefined) throw new Error(`The catalogue has no type ${code}.`);
    return type.id;
  };

  /** A transaction that binds one company and no project, as a company route does. */
  const asCompany = <T>(
    partyOrgId: string,
    work: (transaction: TenantTransaction) => Promise<T>,
  ) => database.withScope({ tenantId, partyOrgId }, work);

  const values = (
    holder: string,
    company: string,
    change: CompanyDocumentChange = {},
  ): NewCompanyDocument => {
    const documentTypeId = change.documentTypeId ?? typeId('O-CLASS-DM');
    const licence = documentTypeId === typeId('O-TRADE');
    return {
      tenantId,
      ownerOrgId: holder,
      companyOrgId: company,
      documentTypeId,
      expirySource: licence ? 'organisation_licence' : 'own',
      referenceNo: '999-TEST-001',
      issueDate: '2026-01-01',
      expiryDate: licence ? null : '2027-01-01',
      createdBy: USER_ID,
      updatedBy: USER_ID,
      ...change,
    };
  };

  const create = (
    holder: string,
    company = holder,
    change: CompanyDocumentChange = {},
  ): Promise<string> =>
    asCompany(holder, async (transaction) => {
      const [row] = await transaction
        .insert(companyDocuments)
        .values(values(holder, company, change))
        .returning({ id: companyDocuments.id });
      return row?.id ?? '';
    });

  const change = (holder: string, id: string, set: CompanyDocumentChange) =>
    asCompany(holder, (transaction) =>
      transaction
        .update(companyDocuments)
        .set(set)
        .where(eq(companyDocuments.id, id))
        .returning({ id: companyDocuments.id }),
    );

  const submit = (holder: string, id: string) =>
    change(holder, id, { state: 'submitted', submittedBy: USER_ID });

  const read = async (id: string) =>
    (await admin.select().from(companyDocuments).where(eq(companyDocuments.id, id)))[0];

  return { ...fixture, typeId, asCompany, values, create, change, submit, read };
}
