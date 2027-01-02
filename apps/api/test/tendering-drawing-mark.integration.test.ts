import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashState } from '../src/platform/audit/canonical-json.js';
import { closeAuthApps } from './support/auth-session-harness.js';
import { storeDrawingFile } from './support/drawing-files.js';
import {
  draft,
  type Member,
  ownerTender,
  PROJECT,
  provisionTenderWorld,
  TENANT,
  tendersUrl,
  type TenderWorld,
  writeHeaders,
} from './support/tender-world.js';

/** From the drawing register to a tender package: publishing a drawing as issued for tender. */
let world: TenderWorld;
let consultant: Member;
let developer: Member;

const drawings = `/api/v1/projects/${PROJECT}/drawings`;

beforeAll(async () => {
  world = await provisionTenderWorld('design');
  ({ consultant, developer } = world.members);
  await world.run(
    `insert into project_member_roles (tenant_id, project_member_id, role_key)
     select tenant_id, id, 'consultant_document_controller' from project_members
     where participant_id = $1`,
    [consultant.participantId],
  );
});

afterAll(async () => {
  await closeAuthApps();
  await world.stop();
});

const post = (member: Member, url: string, body: object, headers: Record<string, string> = {}) =>
  member.browser.request(
    'POST',
    url,
    writeHeaders({ 'idempotency-key': `"${randomUUID()}"`, ...headers }),
    undefined,
    body,
  );

const organisationOf = async (member: Member) => {
  const [row] = await world.run<{ id: string }>(
    'select organisation_id as id from participants where id = $1',
    [member.participantId],
  );
  return row?.id ?? '';
};

/** A design drawing of the consultant's, out for review with the developer. */
async function shared(drawingType = 'detailed_design', phase?: Phase) {
  const created = await post(consultant, drawings, {
    titleEn: 'Ground floor plan',
    disciplineCode: 'ARC',
    drawingType,
  });
  expect(created.statusCode, created.body).toBe(201);
  const drawingId = created.json<{ id: string }>().id;
  if (phase !== undefined) await inPhase(drawingId, phase);
  return sharedRevision(drawingId);
}

/** The next revision of a drawing, out for review with the developer. */
async function sharedRevision(drawingId: string) {
  const revision = await post(consultant, `${drawings}/${drawingId}/revisions`, {
    reasonForIssue: 'For tender',
  });
  const revisionId = revision.json<{ id: string }>().id;
  await storeDrawingFile(world.fixture.adminPool, {
    tenantId: TENANT,
    projectId: PROJECT,
    userId: consultant.userId,
    orgId: await organisationOf(consultant),
    revisionId,
  });
  const at = `${drawings}/${drawingId}/revisions/${revisionId}`;
  const sent = await post(
    consultant,
    `${at}/share`,
    { recipientOrgIds: [await organisationOf(developer)] },
    { 'if-match': '"1"' },
  );
  expect(sent.statusCode, sent.body).toBe(200);
  return { drawingId, revisionId, at };
}

const publish = (member: Member, at: string, body: object) =>
  post(member, `${at}/publish`, body, { 'if-match': '"2"' });

async function addToTender(revisionId: string) {
  const created = await draft(consultant, ownerTender(developer.participantId));
  const { id } = created.json<{ id: string }>();
  return consultant.browser.request(
    'PUT',
    `${tendersUrl()}/${id}/items`,
    writeHeaders({ 'if-match': '"1"' }),
    undefined,
    { items: [{ drawingRevisionId: revisionId }] },
  );
}

describe('publishing a design drawing as issued for tender', () => {
  it('lets the drawing into a tender package', async () => {
    const { at, revisionId } = await shared();

    const published = await publish(consultant, at, { issueForTender: true });

    expect(published.statusCode, published.body).toBe(200);
    expect(published.json()).toMatchObject({ container: 'published', statusCode: 'IFT' });
    const added = await addToTender(revisionId);
    expect(added.statusCode, added.body).toBe(200);
  });

  it('is a choice: published without it, the drawing stays out of a tender', async () => {
    const { at, revisionId } = await shared();

    const published = await publish(consultant, at, {});

    expect(published.json()).toMatchObject({ statusCode: null });
    const added = await addToTender(revisionId);
    expect(added.json()).toMatchObject({ code: 'ITEM_NOT_ISSUED_FOR_TENDER' });
  });

  it('is refused to a company that does not originate the drawing', async () => {
    const { at } = await shared();

    const refused = await publish(developer, at, { issueForTender: true });

    expect([403, 404]).toContain(refused.statusCode);
  });

  it.each(['shop_drawing', 'as_built'])('is refused for a %s', async (drawingType) => {
    const { at } = await shared(drawingType);

    const refused = await publish(consultant, at, { issueForTender: true });

    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json()).toMatchObject({ code: 'DRAWING_NOT_FOR_TENDER' });
  });
});

describe('the tender code is set by publishing alone', () => {
  it.each(['detailed_design', 'shop_drawing'])(
    'is refused when a revision of a %s is created with it',
    async (drawingType) => {
      const created = await post(consultant, drawings, {
        titleEn: 'Sections',
        disciplineCode: 'ARC',
        drawingType,
      });
      const drawingId = created.json<{ id: string }>().id;

      const refused = await post(consultant, `${drawings}/${drawingId}/revisions`, {
        reasonForIssue: 'For tender',
        statusCode: 'IFT',
      });

      expect(refused.statusCode, refused.body).toBe(400);
    },
  );

  // Rows from before the code was reserved: publishing without the mark never keeps it.
  it.each(['detailed_design', 'concept'])(
    'is cleared when a %s that already carries it is published without the mark',
    async (drawingType) => {
      const { at, revisionId } = await shared(drawingType);
      await world.run(`update drawing_revisions set status_code = 'IFT' where id = $1`, [
        revisionId,
      ]);

      const published = await publish(consultant, at, {});

      expect(published.json()).toMatchObject({ container: 'published', statusCode: null });
    },
  );
});

const FOR_TENDER = { issueForTender: true };

type Phase = 'preliminary' | 'contract';

/** What the drawing's phase is when its next revision is numbered: `P` series or `C` series. */
const inPhase = (drawingId: string, phase: Phase) =>
  world.run('update drawings set revision_phase = $2 where id = $1', [drawingId, phase]);

describe('what may be issued for tender', () => {
  it.each(['ifc', 'shop_drawing', 'as_built'])('is not a drawing of type %s', async (type) => {
    const { at } = await shared(type);

    const refused = await publish(consultant, at, FOR_TENDER);

    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json()).toMatchObject({ code: 'DRAWING_NOT_FOR_TENDER' });
  });

  it('may be the first thing published of a drawing', async () => {
    const { at } = await shared('detailed_design', 'contract');

    expect((await publish(consultant, at, FOR_TENDER)).statusCode).toBe(200);
  });

  it.each([
    ['a design revision of the P series', 'preliminary', 200],
    ['a revision issued for construction', 'contract', 422],
  ] as const)('over %s', async (_name, phase, expected) => {
    const first = await shared('detailed_design', phase);
    expect((await publish(consultant, first.at, {})).statusCode).toBe(200);
    const next = await sharedRevision(first.drawingId);

    const response = await publish(consultant, next.at, FOR_TENDER);

    expect(response.statusCode, response.body).toBe(expected);
    if (expected === 422) {
      expect(response.json()).toMatchObject({ code: 'DRAWING_ISSUED_FOR_CONSTRUCTION' });
    }
  });

  it('may replace an earlier tender revision, whatever its series', async () => {
    const first = await shared('detailed_design', 'contract');
    expect((await publish(consultant, first.at, FOR_TENDER)).statusCode).toBe(200);
    const next = await sharedRevision(first.drawingId);

    const response = await publish(consultant, next.at, FOR_TENDER);

    expect(response.statusCode, response.body).toBe(200);
  });

  it('is written to the audit', async () => {
    const { at, revisionId } = await shared();

    await publish(consultant, at, FOR_TENDER);

    const rows = await world.run<{ after_hash: string }>(
      `select after_hash from audit_event
        where record_id = $1 and action = 'drawing_revision.publish'`,
      [revisionId],
    );
    expect(rows).toEqual([
      { after_hash: hashState({ from: 'shared', to: 'published', statusCode: 'IFT' }) },
    ]);
  });
});
