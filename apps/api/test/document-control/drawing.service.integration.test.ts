import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { NumberingService } from '../../src/platform/numbering/numbering.service.js';
import { RecordFileLinks } from '../../src/modules/attachments/record-file-links.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { RecordGrantService } from '../../src/platform/grants/record-grant.service.js';
import { DrawingService } from '../../src/modules/document-control/register/drawing.service.js';
import { IDS, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import {
  setFileStatus,
  sha256Of,
  storeDrawingFile,
  type StoredAs,
} from '../support/drawing-files.js';
import { createCapturingLogger } from '../support/capturing-logger.js';

// The register use cases against the real database: row security, grants and numbering included.

let fixture: GrantsFixture;
let service: DrawingService;
/** Stands in for the submittals module, which will answer from the approved submittal. */
let approved = true;

beforeAll(async () => {
  fixture = await startGrantsFixture({ poolMax: 2 });
  const { logger } = createCapturingLogger();
  service = new DrawingService(
    fixture.database,
    new NumberingService(logger),
    new RecordGrantService(new AuditWriter()),
    new AuditWriter(),
    new RecordFileLinks(new InMemoryObjectStorage(), 60),
    { isApproved: () => Promise.resolve(approved) },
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
  service.create(contractor, { titleEn, disciplineCode: 'ARC', drawingType: 'shop_drawing' });

const store = (revisionId: string, status?: StoredAs) =>
  storeDrawingFile(fixture.postgres.adminPool, { ...contractor, revisionId }, status);

/** A drawing with its first revision in work in progress, its file uploaded and scanned. */
async function withRevision() {
  const drawing = await newDrawing();
  const revision = await service.createRevision(contractor, drawing.id, {
    reasonForIssue: 'First issue',
  });
  const fileId = await store(revision.id);
  return { drawing, revision, fileId };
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
  it('lists the most recently updated first, a page at a time, to every company on it', async () => {
    const older = await newDrawing('Order older');
    const newer = await newDrawing('Order newer');
    const query = { q: 'Order', limit: 1 };

    const first = await service.list(consultant, query);
    const second = await service.list(consultant, {
      ...query,
      cursor: first.page.nextCursor ?? '',
    });

    expect([first.data[0]?.id, second.data[0]?.id]).toEqual([newer.id, older.id]);
    expect(second.page).toEqual({ limit: 1, nextCursor: null });
    await expect(service.list(as(IDS.outsider), { limit: 10 })).rejects.toMatchObject({
      status: 404,
    });
  });

  it('moves a drawing up only for a change every company sees', async () => {
    const at = await withRevision();
    await newDrawing('Later drawing');
    const top = async () => (await service.list(consultant, { limit: 1 })).data[0]?.id;

    // Work in progress is the originator's own: the register must not show that it happened.
    expect(await top()).not.toBe(at.drawing.id);
    const shared = await move(contractor, at, 'share', { recipientOrgIds: [IDS.consultant] });
    expect(await top()).not.toBe(at.drawing.id);
    await move(contractor, { ...at, revision: shared }, 'publish');
    expect(await top()).toBe(at.drawing.id);
  });

  it('filters by discipline, type and container, and takes wildcards in words as text', async () => {
    const roof = await newDrawing('Roof 100% plan');
    const ids = async (filter: Partial<Parameters<typeof service.list>[1]>) =>
      (await service.list(contractor, { limit: 50, ...filter })).data.map((d) => d.id);

    expect(await ids({ q: '100%' })).toEqual([roof.id]);
    expect(await ids({ disciplineCodes: ['MEP'] })).toEqual([]);
    expect(await ids({ q: '100%', disciplineCodes: ['MEP', 'ARC'] })).toEqual([roof.id]);
    expect(await ids({ q: '100%', drawingTypes: ['ifc'], containers: ['wip'] })).toEqual([]);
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
    await store(next.id);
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

describe('the file of a revision', () => {
  const pinned = async (revisionId: string) =>
    (
      await fixture.postgres.adminPool.query<{ attachment_id: string; file_sha256: string }>(
        'select attachment_id, file_sha256 from drawing_revisions where id = $1',
        [revisionId],
      )
    ).rows[0];
  const share = (at: Parameters<typeof move>[1]) =>
    move(contractor, at, 'share', { recipientOrgIds: [IDS.consultant] });
  const bare = async () => {
    const drawing = await newDrawing();
    const revision = await service.createRevision(contractor, drawing.id, {
      reasonForIssue: 'First issue',
    });
    return { drawing, revision };
  };

  it('is needed before the revision can be shared', async () => {
    const at = await bare();
    await store(at.revision.id, 'infected');

    await expect(share(at)).rejects.toMatchObject({ code: 'REVISION_FILE_REQUIRED', status: 422 });
  });

  it.each(['pending_upload', 'quarantined'] as const)(
    'must have passed the scan: a newer %s upload holds the share back',
    async (status) => {
      const at = await withRevision();
      await store(at.revision.id, status);

      await expect(share(at)).rejects.toMatchObject({
        code: 'REVISION_FILE_NOT_READY',
        status: 422,
      });
    },
  );

  it('is the newest clean one, kept with its hash from the share on', async () => {
    const at = await withRevision();
    const newer = await store(at.revision.id);
    await store(at.revision.id, 'infected');

    await share(at);

    expect(await pinned(at.revision.id)).toEqual({
      attachment_id: newer,
      file_sha256: sha256Of(newer),
    });
  });

  it('is checked again at publish', async () => {
    const at = await withRevision();
    const shared = await share(at);
    await setFileStatus(fixture.postgres.adminPool, at.fileId, 'deleted');

    await expect(move(contractor, { ...at, revision: shared }, 'publish')).rejects.toMatchObject({
      code: 'REVISION_FILE_NOT_READY',
      status: 422,
    });
  });
});

const setParticipant = (orgId: string, column: 'status' | 'party_type', value: string) =>
  fixture.postgres.adminPool.query(
    `update participants set ${column} = $3 where project_id = $1 and organisation_id = $2`,
    [IDS.projectA1, orgId, value],
  );
const share = (at: Parameters<typeof move>[1]) =>
  move(contractor, at, 'share', { recipientOrgIds: [IDS.consultant] });

describe('a suspended company', () => {
  it('stops neither a share nor a publish, and can be given neither', async () => {
    await setParticipant(IDS.client, 'status', 'suspended');
    try {
      const at = await withRevision();
      await expect(
        move(contractor, at, 'share', { recipientOrgIds: [IDS.client] }),
      ).rejects.toMatchObject({ status: 422 });

      const shared = await share(at);
      const published = await move(contractor, { ...at, revision: shared }, 'publish');

      expect(published.container).toBe('published');
      const clients = await service.get(as(IDS.client), at.drawing.id);
      expect(clients.revisions).toEqual([]);
    } finally {
      await setParticipant(IDS.client, 'status', 'active');
    }
  });
});

describe('a company that was not given the published revision', () => {
  it('is told that there is one, and nothing about it', async () => {
    const at = await withRevision();
    const shared = await share(at);
    const before = await service.get(as(IDS.client), at.drawing.id);
    await setParticipant(IDS.client, 'status', 'suspended');
    try {
      await move(contractor, { ...at, revision: shared }, 'publish');
    } finally {
      await setParticipant(IDS.client, 'status', 'active');
    }

    const late = await service.get(as(IDS.client), at.drawing.id);
    const holder = await service.get(consultant, at.drawing.id);

    expect(before.publishedRevisionWithheld).toBe(false);
    expect(late).toMatchObject({
      publishedRevisionWithheld: true,
      revisions: [],
      currentRevision: null,
    });
    expect(holder.publishedRevisionWithheld).toBe(false);
  });
});

describe('a shop or as-built drawing', () => {
  it.each(['shop_drawing', 'as_built'] as const)(
    'is not published without an approval (%s)',
    async (drawingType) => {
      const drawing = await service.create(contractor, {
        titleEn: 'Fixing detail',
        disciplineCode: 'ARC',
        drawingType,
      });
      const revision = await service.createRevision(contractor, drawing.id, {
        reasonForIssue: 'First issue',
      });
      await store(revision.id);
      const shared = await share({ drawing, revision });
      approved = false;
      try {
        await expect(
          move(contractor, { drawing, revision: shared }, 'publish'),
        ).rejects.toMatchObject({ code: 'RESUBMISSION_ACTIONS_OPEN', status: 422 });
      } finally {
        approved = true;
      }
    },
  );
});

describe('a design drawing', () => {
  const design = (caller: ReturnType<typeof as>) =>
    service.create(caller, { titleEn: 'Section', disciplineCode: 'ARC', drawingType: 'ifc' });

  it('is not registered by a contractor', async () => {
    await expect(design(contractor)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
  });

  it('is published by the consultant without any submittal, and by nobody who no longer is one', async () => {
    const drawing = await design(consultant);
    const revision = await service.createRevision(consultant, drawing.id, {
      reasonForIssue: 'First issue',
    });
    await storeDrawingFile(fixture.postgres.adminPool, { ...consultant, revisionId: revision.id });
    const shared = await move(consultant, { drawing, revision }, 'share', {
      recipientOrgIds: [IDS.contractor],
    });
    approved = false;
    try {
      await setParticipant(IDS.consultant, 'party_type', 'pmc');
      await expect(
        move(consultant, { drawing, revision: shared }, 'publish'),
      ).rejects.toMatchObject({ status: 403 });
      await setParticipant(IDS.consultant, 'party_type', 'lead_consultant');

      const published = await move(consultant, { drawing, revision: shared }, 'publish');

      expect(published.container).toBe('published');
    } finally {
      approved = true;
      await setParticipant(IDS.consultant, 'party_type', 'lead_consultant');
    }
  });
});

describe('the originator of a drawing', () => {
  it('is offered another revision only when none is open', async () => {
    const at = await withRevision();
    expect((await service.get(contractor, at.drawing.id)).actions).toEqual([]);

    const shared = await share(at);
    await move(contractor, { ...at, revision: shared }, 'publish');

    expect((await service.get(contractor, at.drawing.id)).actions).toEqual(['add-revision']);
  });
});

describe('the pinned file of a published revision', () => {
  it('is not linked once it is no longer clean', async () => {
    const at = await withRevision();
    const shared = await share(at);
    await move(contractor, { ...at, revision: shared }, 'publish');
    const file = () =>
      service.file(contractor, at.drawing.id, at.revision.id, 'inline', () => false);
    await expect(file()).resolves.toMatchObject({ filename: 'sheet.pdf' });

    await setFileStatus(fixture.postgres.adminPool, at.fileId, 'deleted');

    await expect(file()).rejects.toMatchObject({ status: 404 });
  });
});

describe('issuing the published revision to a company that does not have it', () => {
  type At = Awaited<ReturnType<typeof withRevision>>;

  /** A published revision the client was not given: it was suspended at the publish. */
  async function publishedWithoutTheClient() {
    const at = await withRevision();
    const shared = await share(at);
    await setParticipant(IDS.client, 'status', 'suspended');
    try {
      await move(contractor, { ...at, revision: shared }, 'publish');
    } finally {
      await setParticipant(IDS.client, 'status', 'active');
    }
    return at;
  }
  const issue = (at: At, recipientOrgIds: string[], caller = contractor) =>
    service.issue(caller, at.drawing.id, at.revision.id, recipientOrgIds);
  const issues = async (revisionId: string) =>
    (
      await fixture.postgres.adminPool.query<{ after_hash: string }>(
        `select after_hash from audit_event
         where action = 'drawing_revision.issued' and record_id = $1`,
        [revisionId],
      )
    ).rows.length;
  const seenByClient = async (at: At) =>
    (await service.get(as(IDS.client), at.drawing.id)).revisions;

  it('gives it a copy, and says so once in the audit chain', async () => {
    const at = await publishedWithoutTheClient();
    expect(await seenByClient(at)).toEqual([]);

    const issued = await issue(at, [IDS.client]);

    expect(issued).toMatchObject({ id: at.revision.id, container: 'published' });
    expect(await seenByClient(at)).toMatchObject([{ code: 'P01', container: 'published' }]);
    expect(await issues(at.revision.id)).toBe(1);
  });

  it('passes over a company that already holds it, with nothing to record', async () => {
    const at = await publishedWithoutTheClient();
    await issue(at, [IDS.client]);

    await expect(issue(at, [IDS.client, IDS.consultant])).resolves.toMatchObject({
      id: at.revision.id,
    });

    expect(await issues(at.revision.id)).toBe(1);
  });

  it.each(['invited', 'suspended', 'removed'])(
    'refuses a company whose participation is %s, and gives nobody anything',
    async (status) => {
      const at = await publishedWithoutTheClient();
      await setParticipant(IDS.client, 'status', status);
      try {
        await expect(issue(at, [IDS.client])).rejects.toMatchObject({
          code: 'REFERENCE_INVALID',
          status: 422,
        });
      } finally {
        await setParticipant(IDS.client, 'status', 'active');
      }
      expect(await seenByClient(at)).toEqual([]);
    },
  );

  it('refuses the company itself and one outside the project', async () => {
    const at = await publishedWithoutTheClient();

    for (const orgId of [IDS.contractor, IDS.outsider]) {
      await expect(issue(at, [IDS.client, orgId])).rejects.toMatchObject({
        code: 'REFERENCE_INVALID',
      });
    }
    expect(await seenByClient(at)).toEqual([]);
  });

  it('is only for the company that originated the drawing', async () => {
    const at = await publishedWithoutTheClient();

    await expect(issue(at, [IDS.client], consultant)).rejects.toMatchObject({ status: 404 });
  });

  it('is only for the current published revision', async () => {
    const wip = await withRevision();
    await expect(issue(wip, [IDS.client])).rejects.toMatchObject({
      code: 'REVISION_STATE_INVALID',
      status: 422,
    });
    const at = await publishedWithoutTheClient();
    const [published] = (await service.get(contractor, at.drawing.id)).revisions;
    if (published === undefined) throw new Error('The drawing has no revision.');
    await move(contractor, { ...at, revision: published }, 'withdraw', { reason: 'Wrong sheet' });

    await expect(issue(at, [IDS.client])).rejects.toMatchObject({
      code: 'REVISION_STATE_INVALID',
    });
  });

  it('is refused once the file is no longer clean', async () => {
    const at = await publishedWithoutTheClient();
    await setFileStatus(fixture.postgres.adminPool, at.fileId, 'deleted');

    await expect(issue(at, [IDS.client])).rejects.toMatchObject({
      code: 'REVISION_FILE_NOT_READY',
    });
  });
});
