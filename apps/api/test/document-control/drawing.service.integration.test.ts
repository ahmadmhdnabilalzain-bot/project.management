import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { NumberingService } from '../../src/platform/numbering/numbering.service.js';
import { RecordGrantService } from '../../src/platform/grants/record-grant.service.js';
import { DrawingService } from '../../src/modules/document-control/register/drawing.service.js';
import { IDS, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import { createCapturingLogger } from '../support/capturing-logger.js';

// The register use cases against the real database: row security, grants and numbering included.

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
  );
});

afterAll(async () => {
  await fixture.stop();
});

const as = (orgId: string) => ({
  tenantId: IDS.tenantA,
  projectId: IDS.projectA1,
  userId: IDS.user,
  orgId,
});
const contractor = as(IDS.contractor);
const consultant = as(IDS.consultant);

const newDrawing = (titleEn = 'Ground floor plan') =>
  service.create(contractor, { titleEn, disciplineCode: 'ARC', drawingType: 'ifc' });

/** A drawing with its first revision in work in progress. */
async function withRevision() {
  const drawing = await newDrawing();
  const revision = await service.createRevision(contractor, drawing.id, {
    reasonForIssue: 'First issue',
  });
  return { drawing, revision };
}

const move = (
  caller: ReturnType<typeof as>,
  at: { drawing: { id: string }; revision: { id: string; rowVersion: number } },
  action: 'share' | 'withdraw-to-wip' | 'publish' | 'withdraw',
  body: { recipientOrgIds?: string[]; reason?: string } = {},
) => service.move(caller, at.drawing.id, at.revision.id, action, at.revision.rowVersion, body);

describe('adding a drawing', () => {
  it('numbers it through NumberingService, one after the other', async () => {
    const first = await newDrawing();
    const second = await newDrawing();

    expect(first.ref).toMatch(/AAA1/);
    expect(second.ref).not.toBe(first.ref);
    expect(first).toMatchObject({
      originatorOrgId: IDS.contractor,
      originatorName: 'Contractor',
      status: 'active',
      currentRevision: null,
      rowVersion: 1,
    });
  });

  it('is refused to a company that takes no part in the project', async () => {
    await expect(
      service.create(as(IDS.outsider), {
        titleEn: 'x',
        disciplineCode: 'ARC',
        drawingType: 'ifc',
      }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe('reading the register', () => {
  it('lists every drawing to every company on the project, by number, a page at a time', async () => {
    await newDrawing();
    await newDrawing();
    const first = await service.list(consultant, { limit: 1 });
    const second = await service.list(consultant, { limit: 1, cursor: first.nextCursor ?? '' });

    expect(first.items).toHaveLength(1);
    expect(second.items.map((d) => d.ref > String(first.items[0]?.ref))).toEqual([true]);
    await expect(service.list(as(IDS.outsider), { limit: 10 })).rejects.toMatchObject({
      status: 404,
    });
  });

  it('filters by discipline and by words of the title, taking wildcards as text', async () => {
    const roof = await newDrawing('Roof 100% plan');

    expect(
      (await service.list(contractor, { limit: 50, q: '100%' })).items.map((d) => d.id),
    ).toEqual([roof.id]);
    expect((await service.list(contractor, { limit: 50, disciplineCode: 'MEP' })).items).toEqual(
      [],
    );
  });

  it('shows a revision only to a company that holds a grant on it', async () => {
    const { drawing } = await withRevision();

    expect((await service.get(contractor, drawing.id)).revisions).toHaveLength(1);
    expect((await service.get(consultant, drawing.id)).revisions).toEqual([]);
  });

  it('answers 404 for a drawing that is not there', async () => {
    await expect(service.get(contractor, IDS.user)).rejects.toMatchObject({ status: 404 });
  });
});

describe('a revision', () => {
  it('starts in work in progress with the next code, one open at a time', async () => {
    const { drawing, revision } = await withRevision();

    expect(revision).toMatchObject({ seq: 1, code: 'P01', container: 'wip', actions: ['share'] });
    await expect(
      service.createRevision(contractor, drawing.id, { reasonForIssue: 'Again' }),
    ).rejects.toMatchObject({ code: 'REVISION_IN_USE', status: 422 });
  });

  it('is added only by the company that originated the drawing', async () => {
    const drawing = await newDrawing();

    await expect(
      service.createRevision(consultant, drawing.id, { reasonForIssue: 'Not mine' }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('reaches the chosen company when shared and leaves it when taken back', async () => {
    const at = await withRevision();
    const shared = await move(contractor, at, 'share', { recipientOrgIds: [IDS.consultant] });

    expect((await service.get(consultant, at.drawing.id)).revisions).toMatchObject([
      { container: 'shared', actions: [] },
    ]);
    expect((await service.get(as(IDS.client), at.drawing.id)).revisions).toEqual([]);

    await move(contractor, { ...at, revision: shared }, 'withdraw-to-wip');
    expect((await service.get(consultant, at.drawing.id)).revisions).toEqual([]);
  });

  it('taken back leaves no grant behind, not even for a company removed meanwhile', async () => {
    const at = await withRevision();
    const shared = await move(contractor, at, 'share', { recipientOrgIds: [IDS.client] });
    const setClient = (status: string) =>
      fixture.postgres.adminPool.query(
        `update participants set status = $1 where project_id = $2 and organisation_id = $3`,
        [status, IDS.projectA1, IDS.client],
      );

    await setClient('removed');
    try {
      await move(contractor, { ...at, revision: shared }, 'withdraw-to-wip');
    } finally {
      await setClient('active');
    }

    expect((await service.get(as(IDS.client), at.drawing.id)).revisions).toEqual([]);
  });

  it('cannot be shared with nobody, or with a company outside the project', async () => {
    const at = await withRevision();

    await expect(move(contractor, at, 'share')).rejects.toMatchObject({
      code: 'REFERENCE_INVALID',
    });
    await expect(
      move(contractor, at, 'share', { recipientOrgIds: [IDS.outsider] }),
    ).rejects.toMatchObject({ code: 'REFERENCE_INVALID' });
  });

  it('reaches every company with a login when published, and replaces the one before', async () => {
    const at = await withRevision();
    const shared = await move(contractor, at, 'share', { recipientOrgIds: [IDS.consultant] });
    await move(contractor, { ...at, revision: shared }, 'publish');
    const next = await service.createRevision(contractor, at.drawing.id, {
      reasonForIssue: 'Second issue',
    });
    const nextShared = await move(contractor, { ...at, revision: next }, 'share', {
      recipientOrgIds: [IDS.consultant],
    });
    await move(contractor, { ...at, revision: nextShared }, 'publish');

    const seen = await service.get(as(IDS.client), at.drawing.id);
    expect(seen.currentRevision).toMatchObject({ code: 'P02' });
    expect(seen.revisions).toMatchObject([
      { code: 'P02', container: 'published' },
      {
        code: 'P01',
        container: 'archived',
        archiveReason: 'superseded',
        supersededByRevisionId: next.id,
      },
    ]);
  });

  it('refuses a move from the wrong container and a stale version', async () => {
    const at = await withRevision();

    await expect(move(contractor, at, 'publish')).rejects.toMatchObject({
      code: 'REVISION_STATE_INVALID',
    });
    await expect(
      move(contractor, { ...at, revision: { id: at.revision.id, rowVersion: 9 } }, 'share', {
        recipientOrgIds: [IDS.consultant],
      }),
    ).rejects.toMatchObject({ code: 'STALE_VERSION' });
  });

  it('is moved only by the company that originated it', async () => {
    const at = await withRevision();
    const shared = await move(contractor, at, 'share', { recipientOrgIds: [IDS.consultant] });

    await expect(move(consultant, { ...at, revision: shared }, 'publish')).rejects.toMatchObject({
      status: 404,
    });
  });
});
