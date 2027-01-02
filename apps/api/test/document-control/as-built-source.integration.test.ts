import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RecordFileLinks } from '../../src/modules/attachments/record-file-links.js';
import { asBuiltDrawingSource } from '../../src/modules/document-control/register/as-built.source.js';
import { DrawingService } from '../../src/modules/document-control/register/drawing.service.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { RecordGrantService } from '../../src/platform/grants/record-grant.service.js';
import { NumberingService } from '../../src/platform/numbering/numbering.service.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { IDS, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import { createCapturingLogger } from '../support/capturing-logger.js';
import { storeDrawingFile } from '../support/drawing-files.js';

// What another module may link as an as-built drawing, against the real register.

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
    { isApproved: () => Promise.resolve(true) },
  );
});

afterAll(async () => {
  await fixture.stop();
});

const contractor = {
  tenantId: IDS.tenantA,
  projectId: IDS.projectA1,
  userId: IDS.user,
  orgId: IDS.contractor,
};

async function drawing(drawingType: 'as_built' | 'shop_drawing', publish: boolean) {
  const created = await service.create(contractor, {
    titleEn: `A ${drawingType} sheet`,
    disciplineCode: 'ARC',
    drawingType,
  });
  const revision = await service.createRevision(contractor, created.id, {
    reasonForIssue: 'Issue',
  });
  await storeDrawingFile(fixture.postgres.adminPool, { ...contractor, revisionId: revision.id });
  if (!publish) return { revisionId: revision.id, number: created.ref, code: revision.code };
  const shared = await service.move(
    contractor,
    created.id,
    revision.id,
    'share',
    revision.rowVersion,
    { recipientOrgIds: [IDS.consultant] },
  );
  await service.move(contractor, created.id, revision.id, 'publish', shared.rowVersion, {});
  return { revisionId: revision.id, number: created.ref, code: revision.code };
}

type Parties = Record<'originatorOrgId' | 'readerOrgId', string>;

const published = (
  partyOrgId: string,
  ids: string[],
  { originatorOrgId = IDS.contractor, readerOrgId = IDS.consultant }: Partial<Parties> = {},
) =>
  fixture.database.withScope(
    { tenantId: IDS.tenantA, projectId: IDS.projectA1, partyOrgId },
    (tx) =>
      asBuiltDrawingSource.published(tx, IDS.projectA1, ids, { originatorOrgId, readerOrgId }),
  );

describe('the published as-built drawings', () => {
  it('offers a published as-built revision, and no draft or shop drawing', async () => {
    const asBuilt = await drawing('as_built', true);
    const draft = await drawing('as_built', false);
    const shop = await drawing('shop_drawing', true);

    await expect(
      published(IDS.contractor, [asBuilt.revisionId, draft.revisionId, shop.revisionId]),
    ).resolves.toEqual([
      {
        revisionId: asBuilt.revisionId,
        name: `${asBuilt.number} ${asBuilt.code}`,
        disciplineCode: 'ARC',
      },
    ]);
  });

  it("offers only the named originator's drawings, and only those the reader was given", async () => {
    const asBuilt = await drawing('as_built', true);
    const ids = [asBuilt.revisionId];

    await expect(
      published(IDS.contractor, ids, { originatorOrgId: IDS.consultant }),
    ).resolves.toEqual([]);
    await expect(published(IDS.contractor, ids, { readerOrgId: IDS.outsider })).resolves.toEqual(
      [],
    );
  });

  it('offers nothing to a company the register gave no copy to', async () => {
    const asBuilt = await drawing('as_built', true);

    await expect(published(IDS.outsider, [asBuilt.revisionId])).resolves.toEqual([]);
  });
});
