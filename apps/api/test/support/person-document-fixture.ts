import { randomBytes, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import {
  memberships,
  personDocuments,
  personRecords,
  staffRoles,
  users,
} from '../../src/platform/database/schema/index.js';
import { startCompanyDocumentFixture, USER_ID } from './company-document-fixture.js';

/** The company-document fixture plus people and the calls on `person_record` and `person_document`. */

export type PersonDocumentFixture = Awaited<ReturnType<typeof startPersonDocumentFixture>>;
export type PersonValues = typeof personRecords.$inferInsert;
export type DocumentValues = typeof personDocuments.$inferInsert;

export { USER_ID };

/** The shape of a sealed value: the envelope version, then bytes nothing here can open. */
export const sealed = () => Buffer.concat([Buffer.from([1]), randomBytes(40)]);

export async function startPersonDocumentFixture() {
  const fixture = await startCompanyDocumentFixture();
  const { admin, tenantId, asCompany, typeId } = fixture;
  const [role] = await admin.select().from(staffRoles).where(eq(staffRoles.code, 'site_engineer'));
  const staffRoleId = role?.id ?? '';

  /** A user who is a member of the organisation. */
  async function member(organisationId: string): Promise<string> {
    const id = randomUUID();
    await admin.insert(users).values({ id, tenantId, displayName: 'Test User' });
    await admin.insert(memberships).values({ tenantId, userId: id, organisationId });
    return id;
  }

  const personValues = (
    holder: string,
    employer: string,
    subject: { workerId: string } | { userId: string },
    change: Partial<PersonValues> = {},
  ): PersonValues => ({
    tenantId,
    ownerOrgId: holder,
    employerOrgId: employer,
    subjectKind: 'workerId' in subject ? 'worker' : 'user',
    ...subject,
    staffRoleId,
    emirateProfile: 'dubai',
    residencyRegime: 'expatriate',
    createdBy: USER_ID,
    updatedBy: USER_ID,
    ...change,
  });

  const insertPerson = (holder: string, values: PersonValues): Promise<string> =>
    asCompany(holder, async (transaction) => {
      const [row] = await transaction
        .insert(personRecords)
        .values(values)
        .returning({ id: personRecords.id });
      return row?.id ?? '';
    });

  /** A worker whose record, made with them by the database, is taken away again. */
  async function bareWorker(holder: string, employer = holder): Promise<string> {
    const workerId = await fixture.addWorker(holder, employer);
    await admin.delete(personRecords).where(eq(personRecords.workerId, workerId));
    return workerId;
  }

  /** A new worker of `employer` with a person record, both held by `holder`. */
  async function person(holder: string, employer = holder): Promise<string> {
    const workerId = await bareWorker(holder, employer);
    return insertPerson(holder, personValues(holder, employer, { workerId }));
  }

  const documentValues = (
    holder: string,
    personId: string,
    change: Partial<DocumentValues> = {},
  ): DocumentValues => ({
    tenantId,
    ownerOrgId: holder,
    personId,
    documentTypeId: typeId('P-PASSPORT'),
    numberEnc: sealed(),
    numberMask: '••••4567',
    issueDate: '2026-01-01',
    expiryDate: '2031-01-01',
    createdBy: USER_ID,
    updatedBy: USER_ID,
    ...change,
  });

  const createDocument = (
    holder: string,
    personId: string,
    change: Partial<DocumentValues> = {},
  ): Promise<string> =>
    asCompany(holder, async (transaction) => {
      const [row] = await transaction
        .insert(personDocuments)
        .values(documentValues(holder, personId, change))
        .returning({ id: personDocuments.id });
      return row?.id ?? '';
    });

  const changeDocument = (holder: string, id: string, set: Partial<DocumentValues>) =>
    asCompany(holder, (transaction) =>
      transaction
        .update(personDocuments)
        .set(set)
        .where(eq(personDocuments.id, id))
        .returning({ id: personDocuments.id }),
    );

  const submitDocument = (holder: string, id: string) =>
    changeDocument(holder, id, { state: 'submitted', submittedBy: USER_ID });

  const readDocument = async (id: string) =>
    (await admin.select().from(personDocuments).where(eq(personDocuments.id, id)))[0];

  return {
    ...fixture,
    staffRoleId,
    member,
    bareWorker,
    personValues,
    insertPerson,
    person,
    documentValues,
    createDocument,
    changeDocument,
    submitDocument,
    readDocument,
  };
}
