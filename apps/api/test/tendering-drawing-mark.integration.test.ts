import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
async function shared(drawingType = 'detailed_design') {
  const created = await post(consultant, drawings, {
    titleEn: 'Ground floor plan',
    disciplineCode: 'ARC',
    drawingType,
  });
  expect(created.statusCode, created.body).toBe(201);
  const drawingId = created.json<{ id: string }>().id;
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
  return { revisionId, at };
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
