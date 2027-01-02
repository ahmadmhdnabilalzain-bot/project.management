import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { ColumnEncryption } from '../../platform/crypto/index.js';
import type { Database } from '../../platform/database/database.js';
import { participants } from '../../platform/database/schema/participants.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { DEMO_WORKERS, workers } from '../roster/index.js';
import { DEMO_JOB_OF_PERSONA, DEMO_JOB_OF_TRADE } from './demo-person-jobs.js';
import {
  DEMO_USER_DOCUMENTS,
  DEMO_WORKER_DOCUMENTS,
  type DemoPersonDocument,
} from './demo-person-documents.js';
import { sealDocumentNumber } from './person-document-number.js';
import { personDocuments, personRecords } from './person.schema.js';
import { documentTypes, staffRoles } from './staff-documents.schema.js';

export interface DemoPersonDocumentsContext {
  readonly tenantId: string;
  readonly projectId: string;
  /** Holds the people of every record-only company. */
  readonly mainContractorOrgId: string;
  /** Demo company reference to organisation id. */
  readonly organisationIds: ReadonlyMap<string, string>;
  /** Persona id (`u-reema`) to user id. A persona with no user here gets no documents. */
  readonly personaUserIds: ReadonlyMap<string, string>;
  /** `YYYY-MM-DD`, the day every expiry is counted from. */
  readonly cloneDate: string;
  /** The demo user recorded as having entered the documents. */
  readonly actorUserId: string;
  readonly encryption: ColumnEncryption;
}

interface Person {
  readonly company: string;
  readonly companyOrgId: string;
  readonly holder: string;
  /** A worker's name, or a persona id. */
  readonly person: string;
  readonly userId: string | undefined;
  readonly job: string;
  readonly documents: readonly DemoPersonDocument[];
}

interface Reference {
  readonly types: ReadonlyMap<string, string>;
  readonly roles: ReadonlyMap<string, string>;
}

/**
 * Puts the demo people's documents in, submitted, their numbers sealed as a user's are. The demo
 * workers and the staff-document catalogue must be there first. It runs as the application role,
 * one scoped transaction per holder. A person who already has a document is left alone, so running
 * it again adds nothing.
 */
export async function seedDemoPersonDocuments(
  database: Pick<Database, 'withTenant' | 'withScope'>,
  context: DemoPersonDocumentsContext,
): Promise<void> {
  const { tenantId } = context;
  const { people, reference } = await database.withTenant(tenantId, async (transaction) => ({
    people: await planPeople(transaction, context),
    reference: await readReference(transaction),
  }));
  for (const [partyOrgId, held] of Map.groupBy(people, (person) => person.holder)) {
    await database.withScope({ tenantId, partyOrgId }, async (transaction) => {
      for (const person of held) await seedPerson(transaction, context, person, reference);
    });
  }
}

/** Who holds each person's record. Reads tenant-wide rows only. */
async function planPeople(
  transaction: TenantTransaction,
  context: DemoPersonDocumentsContext,
): Promise<Person[]> {
  const appointments = await transaction
    .select({ orgId: participants.organisationId, accessMode: participants.accessMode })
    .from(participants)
    .where(eq(participants.projectId, context.projectId));
  const recordOnly = new Set(
    appointments.filter((row) => row.accessMode === 'record_only').map((row) => row.orgId),
  );
  const trades = new Map(DEMO_WORKERS.map(([, trade, name]) => [name, trade]));
  const rows = [...DEMO_WORKER_DOCUMENTS, ...DEMO_USER_DOCUMENTS];
  return [...Map.groupBy(rows, ([, person]) => person)].flatMap(([person, documents]) => {
    const company = documents[0]?.[0] ?? '';
    const companyOrgId = required(context.organisationIds, company, 'organisation');
    const trade = trades.get(person);
    const userId = context.personaUserIds.get(person);
    // A persona with no account in this installation is left out.
    if (trade === undefined && userId === undefined) return [];
    const job = trade === undefined ? DEMO_JOB_OF_PERSONA[person] : DEMO_JOB_OF_TRADE[trade];
    const holder = recordOnly.has(companyOrgId) ? context.mainContractorOrgId : companyOrgId;
    return [{ company, companyOrgId, holder, person, userId, job: job ?? '', documents }];
  });
}

async function readReference(transaction: TenantTransaction): Promise<Reference> {
  const types = await transaction
    .select({ key: documentTypes.code, id: documentTypes.id })
    .from(documentTypes);
  const roles = await transaction
    .select({ key: staffRoles.code, id: staffRoles.id })
    .from(staffRoles);
  return {
    types: new Map(types.map((row) => [row.key, row.id])),
    roles: new Map(roles.map((row) => [row.key, row.id])),
  };
}

/** What the evaluator needs before it assesses anybody; every demo person is an expatriate. */
const profile = (staffRoleId: string) => ({
  staffRoleId,
  emirateProfile: 'dubai',
  residencyRegime: 'expatriate',
});

/** The person's record: made with a worker by the database, made here for a user. */
async function personId(
  transaction: TenantTransaction,
  context: DemoPersonDocumentsContext,
  person: Person,
  roleId: string,
): Promise<string> {
  const [existing] = await transaction
    .select({ id: personRecords.id, staffRoleId: personRecords.staffRoleId })
    .from(personRecords)
    .leftJoin(workers, eq(workers.id, personRecords.workerId))
    .where(
      person.userId === undefined
        ? and(
            eq(workers.fullName, person.person),
            eq(personRecords.employerOrgId, person.companyOrgId),
          )
        : eq(personRecords.userId, person.userId),
    );
  if (existing !== undefined) {
    if (existing.staffRoleId === null) {
      await transaction
        .update(personRecords)
        .set({ ...profile(roleId), updatedBy: context.actorUserId })
        .where(eq(personRecords.id, existing.id));
    }
    return existing.id;
  }
  if (person.userId === undefined) {
    throw new Error(`Demo documents: no worker ${person.person} of ${person.company}.`);
  }
  const id = randomUUID();
  await transaction.insert(personRecords).values({
    ...profile(roleId),
    id,
    tenantId: context.tenantId,
    ownerOrgId: person.holder,
    employerOrgId: person.companyOrgId,
    subjectKind: 'user',
    userId: person.userId,
    isSynthetic: true,
    createdBy: context.actorUserId,
    updatedBy: context.actorUserId,
  });
  return id;
}

async function seedPerson(
  transaction: TenantTransaction,
  context: DemoPersonDocumentsContext,
  person: Person,
  reference: Reference,
): Promise<void> {
  const record = await personId(
    transaction,
    context,
    person,
    required(reference.roles, person.job, 'staff role'),
  );
  const existing = await transaction
    .select({ id: personDocuments.id })
    .from(personDocuments)
    .where(eq(personDocuments.personId, record))
    .limit(1);
  if (existing.length > 0) return;

  const actor = context.actorUserId;
  for (const [, , typeCode, number, expiryDay] of person.documents) {
    const id = randomUUID();
    const sealed = await sealDocumentNumber(context.encryption, transaction, {
      personId: record,
      documentId: id,
      number,
    });
    await transaction.insert(personDocuments).values({
      ...sealed,
      id,
      tenantId: context.tenantId,
      ownerOrgId: person.holder,
      personId: record,
      documentTypeId: required(reference.types, typeCode, 'document type'),
      issueDate: addDays(context.cloneDate, expiryDay - 365),
      expiryDate: addDays(context.cloneDate, expiryDay),
      createdBy: actor,
      updatedBy: actor,
    });
    await transaction
      .update(personDocuments)
      .set({ state: 'submitted', submittedBy: actor })
      .where(eq(personDocuments.id, id));
  }
}

function addDays(date: string, days: number): string {
  const moved = new Date(`${date}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
}

function required<T>(map: ReadonlyMap<string, T>, key: string, what: string): T {
  const value = map.get(key);
  if (value === undefined) throw new Error(`Demo documents: no ${what} for ${key}.`);
  return value;
}
