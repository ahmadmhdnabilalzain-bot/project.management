import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  DEMO_COMPANY_DOCUMENTS,
  seedDemoCompanyDocuments,
} from '../src/modules/staff-documents/index.js';
import { companyDocuments } from '../src/platform/database/schema/index.js';
import {
  type CompanyDocumentFixture,
  startCompanyDocumentFixture,
  USER_ID,
} from './support/company-document-fixture.js';

let fixture: CompanyDocumentFixture;

beforeAll(async () => {
  fixture = await startCompanyDocumentFixture();
});

afterAll(async () => {
  await fixture.postgres.stop();
});

describe('the demo company documents', () => {
  it('are those of the seed file, without the VAT registrations', () => {
    const yaml = parse(
      readFileSync(
        new URL(
          '../../../docs/design/demo-seed/07-provisional-staff-documents.yaml',
          import.meta.url,
        ),
        'utf8',
      ),
    ) as {
      provisional_staff_documents: {
        company_documents: {
          company: string;
          type: string;
          number: string;
          expiry_day: number;
        }[];
      };
    };

    expect(DEMO_COMPANY_DOCUMENTS).toEqual(
      yaml.provisional_staff_documents.company_documents
        .filter((row) => row.type !== 'O-VAT')
        .map((row) => [row.company, row.type, row.number, row.expiry_day]),
    );
  });

  it('are written once, submitted, each held by the company or its main contractor', async () => {
    const references = [...new Set(DEMO_COMPANY_DOCUMENTS.map(([company]) => company))];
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
    const seed = () =>
      seedDemoCompanyDocuments(fixture.database, {
        tenantId: fixture.tenantId,
        projectId: fixture.projectIds.main,
        mainContractorOrgId,
        organisationIds: ids,
        cloneDate: '2026-06-01',
        actorUserId: USER_ID,
      });

    await seed();
    await seed();

    const rows = await fixture.admin.select().from(companyDocuments);
    expect(rows).toHaveLength(DEMO_COMPANY_DOCUMENTS.length);
    expect(rows.every((row) => row.state === 'submitted' && row.isSynthetic)).toBe(true);
    for (const row of rows) {
      const reference = [...ids].find(([, id]) => id === row.companyOrgId)?.[0] ?? '';
      expect(row.ownerOrgId).toBe(
        /^(dom|nsc)-/.test(reference) ? mainContractorOrgId : row.companyOrgId,
      );
    }
    const [insurance] = await fixture.admin
      .select()
      .from(companyDocuments)
      .where(eq(companyDocuments.referenceNo, '999-INS-PI-017'));
    expect(insurance?.expiryDate).toBe('2026-04-24');
  });
});
