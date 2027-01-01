import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { sql } from 'drizzle-orm';
import type { DemoSheet } from '../src/modules/document-control/demo-sheets.js';
import { RecordFileLinks } from '../src/modules/attachments/record-file-links.js';
import {
  DEMO_DRAWINGS,
  seedDemoDrawings,
} from '../src/modules/document-control/register/demo-seed.js';
import { closedDrawingApproval } from '../src/modules/document-control/register/drawing-approval.js';
import { DrawingService } from '../src/modules/document-control/register/drawing.service.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { grtAttachments } from '../src/platform/database/schema/index.js';
import type { TenantTransaction } from '../src/platform/database/tenant-transaction.js';
import { RecordGrantService } from '../src/platform/grants/record-grant.service.js';
import { NumberingService } from '../src/platform/numbering/numbering.service.js';
import { InMemoryObjectStorage } from '../src/platform/storage/index.js';
import { pendingKeyFor, storedKeyFor } from '../src/modules/attachments/attachment.storage.js';
import { IDS, startGrantsFixture, type GrantsFixture } from './grants/grants-fixture.js';
import { createCapturingLogger } from './support/capturing-logger.js';

interface YamlDocument {
  register_only?: boolean;
  kind: string;
  number: string;
  title: string;
  discipline: string;
  status: string;
  owner_company: string;
}

const yaml = parse(
  readFileSync(
    new URL('../../../docs/design/demo-seed/03-documents-submittals-rfis.yaml', import.meta.url),
    'utf8',
  ),
) as { documents: YamlDocument[] };
// `register_only` records are loaded through the API for the showcase, not by this seed.
const sheets = yaml.documents.filter(
  (document) => document.kind === 'drawing' && document.register_only !== true,
);
const DISCIPLINES: Record<string, string> = {
  architecture: 'ARC',
  structure: 'STR',
  mep: 'MEP',
  elv: 'ELV',
};

let fixture: GrantsFixture;
let service: DrawingService;

beforeAll(async () => {
  fixture = await startGrantsFixture({ poolMax: 2 });
  const { logger } = createCapturingLogger();
  service = new DrawingService(
    fixture.database,
    new NumberingService(logger),
    new RecordGrantService(new AuditWriter()),
    new AuditWriter(),
    new RecordFileLinks(new InMemoryObjectStorage(), 60),
    closedDrawingApproval,
  );
  await fixture.postgres.adminPool.query(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Demo') on conflict do nothing`,
    [IDS.user, IDS.tenantA],
  );
});

afterAll(async () => {
  await fixture.stop();
});

/** The files the seed asked to put on revisions, in the order it asked. */
const attached: string[] = [];

/** Stands in for the upload and the scan, in the transaction that creates the revision. */
async function attachSheet(
  tx: TenantTransaction,
  caller: { tenantId: string; projectId: string; userId: string; orgId: string },
  revisionId: string,
  sheet: DemoSheet,
): Promise<void> {
  attached.push(sheet.file);
  const id = crypto.randomUUID();
  const owner = {
    tenantId: caller.tenantId,
    projectId: caller.projectId,
    protectedFor: revisionId,
  };
  await tx.insert(grtAttachments).values({
    id,
    tenantId: caller.tenantId,
    projectId: caller.projectId,
    recordType: 'drawing_revision',
    recordId: revisionId,
    uploadedBy: caller.userId,
    uploadedOrgId: caller.orgId,
    originalFilename: sheet.file,
    declaredContentType: 'application/pdf',
    sizeBytes: 2048,
    storageKey: pendingKeyFor(owner, id),
  });
  await tx.execute(
    sql`update grt_attachments set status = 'quarantined', sha256 = ${'a'.repeat(64)},
        storage_key = ${storedKeyFor(owner, id)} where id = ${id}`,
  );
  await tx.execute(sql`update grt_attachments set status = 'clean' where id = ${id}`);
}

const seed = () =>
  seedDemoDrawings(fixture.database, service, {
    tenantId: IDS.tenantA,
    projectId: IDS.projectA1,
    userId: IDS.user,
    mainContractorOrgId: IDS.contractor,
    leadConsultantOrgId: IDS.consultant,
    organisationIds: new Map([
      ['lead-alder-finch', IDS.consultant],
      ['gc-ironbark', IDS.contractor],
      ['struct-ridgeline', IDS.consultant],
      ['mep-palmcool', IDS.subcontractor],
      ['nsc-sentinel-vision', IDS.subcontractor],
    ]),
    attachSheet,
  });

describe('the demo drawings', () => {
  it('are the nine sheets of the seed file', () => {
    const fromCode = DEMO_DRAWINGS.flatMap((drawing) =>
      drawing.revisions.map((status, index) => ({
        number: drawing.number,
        title: drawing.titleEn,
        discipline: drawing.disciplineCode,
        owner_company: drawing.ownerCompany,
        // A published revision that another one follows is archived by the publish.
        status:
          status === 'published' && index < drawing.revisions.length - 1 ? 'archived' : status,
      })),
    );
    const fromYaml = sheets
      .map(({ number, title, discipline, owner_company, status }) => ({
        number,
        title,
        discipline: DISCIPLINES[discipline],
        owner_company,
        status,
      }))
      .sort((a, b) => a.number.localeCompare(b.number) || a.status.localeCompare(b.status));

    expect(
      fromCode.sort((a, b) => a.number.localeCompare(b.number) || a.status.localeCompare(b.status)),
    ).toEqual(fromYaml);
    expect(fromCode).toHaveLength(9);
  });

  it('are registered once, each revision in its state, by a company with a login', async () => {
    await seed();
    await seed();

    // Each revision got its own sheet, and the second run attached nothing.
    expect(attached).toEqual([
      'ARC-GA-101-C.pdf',
      'ARC-RCP-210-C.pdf',
      'ARC-RCP-210-D.pdf',
      'STR-SL-301-B.pdf',
      'STR-RF-501-A.pdf',
      'ARC-LH-401-B.pdf',
      'MEP-HV-220-A.pdf',
      'ELV-CC-301-B.pdf',
      'ARC-SD-501-A.pdf',
    ]);

    const { rows } = await fixture.postgres.adminPool.query<{
      owner_org_id: string;
      container: string;
      revisions: number;
    }>(
      `select owner_org_id, container, count(*)::int as revisions from drawing_revisions
       group by 1, 2 order by 1, 2`,
    );
    expect(rows).toEqual([
      // A subcontractor on record has no login: the main contractor holds its sheets.
      { owner_org_id: IDS.contractor, container: 'shared', revisions: 3 },
      { owner_org_id: IDS.consultant, container: 'archived', revisions: 1 },
      { owner_org_id: IDS.consultant, container: 'published', revisions: 5 },
    ]);
  });

  it('are found by discipline whatever the case of the code', async () => {
    const found = async (disciplineCodes: readonly string[]) => {
      const page = await service.list(
        {
          tenantId: IDS.tenantA,
          projectId: IDS.projectA1,
          userId: IDS.user,
          orgId: IDS.consultant,
        },
        { limit: 50, disciplineCodes },
      );
      return page.data.map((drawing) => drawing.disciplineCode);
    };

    expect(await found(['architecture', 'ar', 'arc', 'arch'])).toEqual([
      'ARC',
      'ARC',
      'ARC',
      'ARC',
    ]);
    expect(await found(['Mep'])).not.toEqual([]);
    expect(await found(['ar'])).toEqual([]);
  });

  it('are written with their discipline in upper case', async () => {
    const created = await service.create(
      { tenantId: IDS.tenantA, projectId: IDS.projectA1, userId: IDS.user, orgId: IDS.contractor },
      { titleEn: 'Plant room, shop drawing', disciplineCode: 'mep', drawingType: 'shop_drawing' },
    );

    expect(created.disciplineCode).toBe('MEP');
  });

  it('put the shared sheets in front of the consultant', async () => {
    const page = await service.list(
      { tenantId: IDS.tenantA, projectId: IDS.projectA1, userId: IDS.user, orgId: IDS.consultant },
      { limit: 50, containers: ['shared'] },
    );

    expect(page.data.map((drawing) => drawing.titleEn).sort()).toEqual([
      'CCTV layout, L7 to L9 (shop drawing)',
      'HVAC ceiling void coordination, L7',
      'Level 5 toilet core, shop drawing',
    ]);
  });
});
