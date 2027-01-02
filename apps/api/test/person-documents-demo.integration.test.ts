import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { seedDemoRoster, seedTrades } from '../src/modules/roster/index.js';
import {
  DEMO_USER_DOCUMENTS,
  DEMO_WORKER_DOCUMENTS,
  seedDemoPersonDocuments,
} from '../src/modules/staff-documents/index.js';
import { ColumnEncryption } from '../src/platform/crypto/column-encryption.js';
import { DevelopmentKeyPort } from '../src/platform/crypto/development-key-port.js';
import { DrizzlePersonDataKeyStore } from '../src/platform/crypto/person-data-key-store.js';
import { PersonDataKeys } from '../src/platform/crypto/person-data-keys.js';
import { Database } from '../src/platform/database/database.js';
import { personDocuments, personRecords } from '../src/platform/database/schema/index.js';
import {
  type PersonDocumentFixture,
  startPersonDocumentFixture,
  USER_ID,
} from './support/person-document-fixture.js';

const read = (file: string): unknown =>
  parse(readFileSync(new URL(`../../../docs/design/demo-seed/${file}`, import.meta.url), 'utf8'));

interface Organisation {
  readonly workers: readonly { id: string; person: string }[];
  readonly positions: readonly { id: string; persona: string | null }[];
}
interface Documents {
  readonly staff_documents: readonly {
    holder: string;
    company: string;
    type: string;
    number: string;
    expiry_day: number;
  }[];
}

const CLONE_DATE = '2026-06-01';

describe('the demo documents of people', () => {
  const organisation = (
    read('06-provisional-organisation.yaml') as { provisional_organisation: Organisation }
  ).provisional_organisation;
  const documents = (
    read('07-provisional-staff-documents.yaml') as { provisional_staff_documents: Documents }
  ).provisional_staff_documents.staff_documents;

  const expected = (who: ReadonlyMap<string, string>) =>
    documents.flatMap((row) => {
      const person = who.get(row.holder);
      return person === undefined
        ? []
        : [[row.company, person, row.type, row.number, row.expiry_day]];
    });

  it('are those of the seed files, for everybody who can have a record', () => {
    expect(DEMO_WORKER_DOCUMENTS).toEqual(
      expected(new Map(organisation.workers.map((one) => [one.id, one.person]))),
    );
    expect(DEMO_USER_DOCUMENTS).toEqual(
      expected(
        new Map(
          organisation.positions.flatMap((one) =>
            one.persona === null ? [] : [[one.id, one.persona] as const],
          ),
        ),
      ),
    );
  });

  describe('loaded into a database', () => {
    let fixture: PersonDocumentFixture;

    beforeAll(async () => {
      fixture = await startPersonDocumentFixture();
    });

    afterAll(async () => {
      await fixture.postgres.stop();
    });

    it('are written once, submitted and sealed, each held by who holds the person', async () => {
      const { admin, tenantId } = fixture;
      const provisioning = new Database(fixture.postgres.adminPool, 10_000, {
        requireRestrictedRole: false,
      });
      await provisioning.withTenant(tenantId, (tx) => seedTrades(tx, tenantId));
      const references = [
        ...new Set([...DEMO_WORKER_DOCUMENTS, ...DEMO_USER_DOCUMENTS].map(([company]) => company)),
      ];
      const ids = new Map<string, string>();
      for (const reference of references) {
        const subcontracted = /^(dom|nsc)-/.test(reference);
        ids.set(
          reference,
          await fixture.company(
            subcontracted
              ? { partyType: 'domestic_subcontractor', accessMode: 'record_only' }
              : {
                  partyType:
                    reference === 'gc-ironbark' ? 'main_contractor' : 'enabling_contractor',
                },
          ),
        );
      }
      const mainContractorOrgId = ids.get('gc-ironbark') ?? '';
      // One persona is left without an account, to show that it is passed over.
      const personaUserIds = new Map<string, string>();
      for (const [company, persona] of DEMO_USER_DOCUMENTS) {
        if (persona === 'u-sami' || personaUserIds.has(persona)) continue;
        personaUserIds.set(persona, await fixture.member(ids.get(company) ?? ''));
      }
      const context = {
        tenantId,
        projectId: fixture.projectIds.main,
        mainContractorOrgId,
        organisationIds: ids,
        cloneDate: CLONE_DATE,
        actorUserId: USER_ID,
      };
      await seedDemoRoster(fixture.database, { ...context, fromDate: CLONE_DATE });
      const logger = { info: vi.fn(), debug: vi.fn(), error: vi.fn() };
      const encryption = new ColumnEncryption(
        new PersonDataKeys(
          new DevelopmentKeyPort(new Uint8Array(32).fill(7)),
          new DrizzlePersonDataKeyStore(),
          logger,
        ),
        logger,
      );
      const seed = () =>
        seedDemoPersonDocuments(fixture.database, { ...context, personaUserIds, encryption });

      await seed();
      await seed();

      const rows = await admin
        .select({ document: personDocuments, person: personRecords })
        .from(personDocuments)
        .innerJoin(personRecords, eq(personRecords.id, personDocuments.personId));
      const withAccount = DEMO_USER_DOCUMENTS.filter(([, persona]) => persona !== 'u-sami');
      expect(rows).toHaveLength(DEMO_WORKER_DOCUMENTS.length + withAccount.length);
      expect(rows.every(({ document }) => document.state === 'submitted')).toBe(true);
      expect(rows.every(({ document }) => document.numberEnc !== null)).toBe(true);
      expect(rows.every(({ person }) => person.staffRoleId !== null)).toBe(true);
      for (const { person } of rows) {
        const recordOnly = [...ids].some(
          ([reference, id]) => id === person.employerOrgId && /^(dom|nsc)-/.test(reference),
        );
        expect(person.ownerOrgId).toBe(recordOnly ? mainContractorOrgId : person.employerOrgId);
      }
      // The first row of file 07 for a worker: its expiry is counted from the clone day.
      const [, , , number, day] = DEMO_WORKER_DOCUMENTS[0] ?? [];
      const mask = `••••${(number ?? '').slice(-4)}`;
      const expiry = new Date(`${CLONE_DATE}T00:00:00Z`);
      expiry.setUTCDate(expiry.getUTCDate() + (day ?? 0));
      expect(
        rows
          .filter(({ document }) => document.numberMask === mask)
          .map((r) => r.document.expiryDate),
      ).toContain(expiry.toISOString().slice(0, 10));
    });
  });
});
