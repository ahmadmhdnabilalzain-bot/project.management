/**
 * What the other companies read while a decision is back with the company that raised it: the
 * version last sent. Changes appear when it is sent again, and never if it is withdrawn first.
 */
import { randomUUID } from 'node:crypto';
import type { DecisionDetail, DecisionListResponse, DecisionUpdateList } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { describeDecisions } from '../../src/modules/client-decisions/decision.describe.js';
import {
  call,
  fixture,
  run,
  startStoryWith,
  stopStory,
  userOf,
  type Person,
} from '../document-control/submittal-story.fixture.js';
import { recordingLogger } from '../events/support.js';
import { IDS } from '../grants/grants-fixture.js';
import {
  DECISIONS,
  decisionStep,
  readDecision,
  sentDecision,
  withSignedApprovals,
} from './decision-story.fixture.js';

beforeAll(async () => {
  await startStoryWith(withSignedApprovals);
});
afterAll(stopStory);

const stepped = async (who: string, id: string, verb: string, body?: Record<string, unknown>) => {
  const response = await decisionStep(who, id, verb, body);
  expect(response.statusCode, response.body).toBe(verb === 'supersede' ? 201 : 200);
  return response.json<DecisionDetail>();
};

const NEW_DATE = '2099-09-01';

/** The client sends it back, and the company that raised it rewrites the question. */
async function returnedAndRewritten(): Promise<DecisionDetail> {
  const sent = await sentDecision('manager');
  await stepped('developer', sent.id, 'return', { comment: 'Show a darker stone.' });
  const { rowVersion } = await readDecision('manager', sent.id);
  const edited = await call('manager', 'PATCH', `${DECISIONS}/${sent.id}`, {
    body: {
      titleEn: 'Rewritten question',
      dueDate: NEW_DATE,
      dueReasonCode: 'agreed_in_meeting',
    },
    version: rowVersion,
  });
  expect(edited.statusCode, edited.body).toBe(200);
  const added = await call('manager', 'POST', `${DECISIONS}/${sent.id}/options`, {
    body: { labelEn: 'Basalt', lang: 'en' },
  });
  expect(added.statusCode, added.body).toBe(201);
  return sent;
}

const shownTo = async (who: string, id: string) => {
  const decision = await readDecision(who, id);
  return {
    title: decision.titleEn,
    due: decision.dueDate,
    options: decision.options.map((option) => option.labelEn),
  };
};

const listedFrom = async (who: string, day: string) =>
  (await call(who, 'GET', `${DECISIONS}?dueAfter=${day}&limit=100`))
    .json<DecisionListResponse>()
    .data.map((row) => row.id);

const kinds = async (who: string, id: string) =>
  (await call(who, 'GET', `${DECISIONS}/${id}/updates`))
    .json<DecisionUpdateList>()
    .data.map((update) => update.kind);

const SENT = { title: 'Lobby floor finish', due: '2099-03-01', options: ['Marble', 'Granite'] };
const REWRITTEN = {
  title: 'Rewritten question',
  due: NEW_DATE,
  options: ['Marble', 'Granite', 'Basalt'],
};

/** A clean picture on an option, put there by the company that raised the decision. */
async function placedFile(id: string, optionId: string | undefined): Promise<string> {
  const upload = await call('manager', 'POST', '/attachments', {
    body: {
      recordType: 'client_decision',
      recordId: id,
      filename: 'sample.pdf',
      contentType: 'application/pdf',
      sizeBytes: 12,
    },
  });
  const fileId = upload.json<{ attachment: { id: string } }>().attachment.id;
  await run(`update grt_attachments set status = 'quarantined', sha256 = $2 where id = $1`, [
    fileId,
    'c'.repeat(64),
  ]);
  await run(`update grt_attachments set status = 'clean' where id = $1`, [fileId]);
  const placed = await call('manager', 'POST', `${DECISIONS}/${id}/files`, {
    body: { attachmentId: fileId, role: 'option_image', optionId, containsPrices: false },
  });
  expect(placed.statusCode, placed.body).toBe(201);
  return fileId;
}

describe('a returned decision', () => {
  it('is read as last sent by the others, on the record, the list and the history', async () => {
    const { id } = await returnedAndRewritten();

    expect(await shownTo('manager', id)).toEqual(REWRITTEN);
    expect(await shownTo('developer', id)).toEqual(SENT);
    expect(await listedFrom('manager', '2099-08-01')).toContain(id);
    expect(await listedFrom('developer', '2099-08-01')).not.toContain(id);
    expect(await listedFrom('developer', '2099-02-01')).toContain(id);
    expect(await kinds('manager', id)).toContain('redated');
    expect(await kinds('developer', id)).not.toContain('redated');

    await stepped('manager', id, 'submit');

    expect(await shownTo('developer', id)).toEqual(REWRITTEN);
    expect(await kinds('developer', id)).toContain('redated');
  });

  it('never shows the changes when it is withdrawn instead', async () => {
    const { id } = await returnedAndRewritten();

    await stepped('manager', id, 'withdraw', { reason: 'No longer needed.' });

    expect(await shownTo('developer', id)).toEqual(SENT);
    expect(await shownTo('manager', id)).toEqual(REWRITTEN);
  });

  it('keeps a file that has gone out, whatever is done to its role', async () => {
    const sent = await sentDecision('manager');
    const { id } = sent;
    await stepped('developer', id, 'return', { comment: 'Show a darker stone.' });
    const optionId = sent.options[0]?.id;
    const fileId = await placedFile(id, optionId);
    await stepped('manager', id, 'submit');
    await stepped('developer', id, 'return', { comment: 'Still too light.' });
    const row = (await readDecision('manager', id)).files.find(
      (file) => file.attachmentId === fileId,
    );

    const removed = await call('manager', 'DELETE', `${DECISIONS}/${id}/files/${row?.id}`);
    expect(removed.statusCode, removed.body).toBe(422);

    // Taking the option away takes the role, not the file from those who were sent it.
    const option = await call('manager', 'DELETE', `${DECISIONS}/${id}/options/${optionId}`);
    expect(option.statusCode, option.body).toBe(200);
    expect((await call('developer', 'GET', `/attachments/${fileId}`)).statusCode).toBe(200);
    expect((await readDecision('developer', id)).files.map((file) => file.attachmentId)).toEqual([
      fileId,
    ]);
  });
});

describe('a replacement that is withdrawn after it was sent', () => {
  it('leaves the decided one replaceable', async () => {
    const old = await sentDecision('manager');
    await stepped('developer', old.id, 'answer', { selectedOptionId: old.options[0]?.id });
    const body = { dueDate: '2099-06-01', dueReasonCode: 'agreed_in_meeting' };
    const next = await stepped('manager', old.id, 'supersede', body);
    await stepped('manager', next.id, 'submit');
    expect((await readDecision('manager', old.id)).supersededByDecisionId).toBe(next.id);

    await stepped('manager', next.id, 'withdraw', { reason: 'Keep the first answer.' });

    const standing = await readDecision('manager', old.id);
    expect(standing.supersededByDecisionId).toBeNull();
    expect(standing.actions).toEqual(['supersede']);
    const again = await stepped('manager', old.id, 'supersede', body);
    await stepped('manager', again.id, 'submit');
    expect((await readDecision('developer', old.id)).supersededByDecisionId).toBe(again.id);
  });
});

/** The trades of the person's roles from now on. */
const limit = (who: Person, disciplines: 'all' | readonly string[]) =>
  run(
    `update project_member_roles r set abac_conditions = $2 from project_members m
      where r.project_member_id = m.id and m.user_id = $1`,
    [userOf(who), JSON.stringify({ disciplines, locations: 'all' })],
  );

const listed = async (who: string, query: string) =>
  (await call(who, 'GET', `${DECISIONS}?limit=100&${query}`)).json<DecisionListResponse>();

/** The places of the person's roles from now on: node ids. */
const limitPlaces = (who: Person, locations: 'all' | readonly string[]) =>
  run(
    `update project_member_roles r set abac_conditions = $2 from project_members m
      where r.project_member_id = m.id and m.user_id = $1`,
    [userOf(who), JSON.stringify({ disciplines: 'all', locations })],
  );

const places = { a: '', b: '' };

async function placed(code: string): Promise<string> {
  const id = randomUUID();
  await run(
    `insert into location_nodes (id, tenant_id, project_id, node_type, code, name_en, path, depth,
       sort_order, created_by, updated_by)
     values ($1, $2, $3, 'plot', $4, $4, '/' || $4, 0, 0, $5, $5)`,
    [id, IDS.tenantA, IDS.projectA1, code, userOf('manager')],
  );
  return id;
}

/** Sent at place A with a file, returned, and then moved to place B without being sent again. */
async function returnedAndRelocated(): Promise<{ id: string; fileId: string }> {
  const sent = await sentDecision('manager', { locationNodeId: places.a });
  const { id } = sent;
  await stepped('developer', id, 'return', { comment: 'Add a picture.' });
  const fileId = await placedFile(id, sent.options[0]?.id);
  await stepped('manager', id, 'submit');
  await stepped('developer', id, 'return', { comment: 'Show a darker stone.' });
  const { rowVersion } = await readDecision('manager', id);
  const edited = await call('manager', 'PATCH', `${DECISIONS}/${id}`, {
    body: { locationNodeId: places.b },
    version: rowVersion,
  });
  expect(edited.statusCode, edited.body).toBe(200);
  return { id, fileId };
}

/** Everywhere a company limited to some places can come across the decision. */
async function reachOf(place: string, id: string, fileId: string) {
  await limitPlaces('developer', [place]);
  const response = await call('developer', 'GET', `${DECISIONS}/${id}`);
  const list = await listed('developer', '');
  return {
    status: response.statusCode,
    listed: list.data.some((row) => row.id === id),
    file: (await call('developer', 'GET', `/attachments/${fileId}`)).statusCode,
    told: (await noticeOf('developer', IDS.client, id))?.title,
  };
}

const READ = { status: 200, listed: true, file: 200, told: 'Lobby floor finish' };
const NOTHING = { status: 404, listed: false, file: 404, told: undefined };

describe('an unsent change of place', () => {
  beforeAll(async () => {
    places.a = await placed('A');
    places.b = await placed('B');
  });

  it('neither takes the record from a limited reader nor gives it to another', async () => {
    const { id, fileId } = await returnedAndRelocated();

    try {
      expect(await reachOf(places.a, id, fileId)).toEqual(READ);
      expect(await reachOf(places.b, id, fileId)).toEqual(NOTHING);

      // The tree arranged anew: the place that was sent keeps its readers.
      await run(`update location_nodes set parent_id = $2, path = '/B/A', depth = 1 where id = $1`, [
        places.a,
        places.b,
      ]);
      expect(await reachOf(places.a, id, fileId)).toEqual(READ);
    } finally {
      await limitPlaces('developer', 'all');
      await run(`update location_nodes set parent_id = null, path = '/A', depth = 0 where id = $1`, [places.a]);
    }
  });
});

/** Sent, returned, and then changed in everything a list reads it by. */
async function returnedAndMoved(): Promise<{ id: string; fileId: string }> {
  const sent = await sentDecision('manager', {
    disciplineCode: 'ARC',
    category: 'scope_choice',
  });
  const { id } = sent;
  await stepped('developer', id, 'return', { comment: 'Add a picture.' });
  const fileId = await placedFile(id, sent.options[0]?.id);
  await stepped('manager', id, 'submit');
  await stepped('developer', id, 'return', { comment: 'Show a darker stone.' });
  const { rowVersion } = await readDecision('manager', id);
  const edited = await call('manager', 'PATCH', `${DECISIONS}/${id}`, {
    body: {
      titleEn: 'Rewritten question',
      disciplineCode: 'MEP',
      category: 'finish_selection',
      criticalToHandover: true,
      dueDate: NEW_DATE,
      dueReasonCode: 'agreed_in_meeting',
    },
    version: rowVersion,
  });
  expect(edited.statusCode, edited.body).toBe(200);
  return { id, fileId };
}

const noticeOf = async (who: Person, organisationId: string, id: string) =>
  (
    await describeDecisions(fixture.database, recordingLogger())(
      { tenantId: IDS.tenantA, userId: userOf(who), organisationId, locale: 'en' },
      [{ type: 'client_decision', id, projectId: IDS.projectA1 }],
    )
  ).get(id);

describe('an unsent change of trade', () => {
  it('neither takes the record from a limited reader nor gives it to another', async () => {
    const { id, fileId } = await returnedAndMoved();
    const readsAs = async (trade: string) => {
      await limit('developer', [trade]);
      const response = await call('developer', 'GET', `${DECISIONS}/${id}`);
      const list = await listed('developer', 'category=scope_choice');
      return {
        status: response.statusCode,
        listed: list.data.some((row) => row.id === id),
        file: (await call('developer', 'GET', `/attachments/${fileId}`)).statusCode,
        told: (await noticeOf('developer', IDS.client, id))?.title,
      };
    };

    try {
      expect(await readsAs('ARC')).toEqual({
        status: 200,
        listed: true,
        file: 200,
        told: 'Lobby floor finish',
      });
      expect(await readsAs('MEP')).toEqual({
        status: 404,
        listed: false,
        file: 404,
        told: undefined,
      });
    } finally {
      await limit('developer', 'all');
    }
  });

  it('leaves the list of the others filtered and paged by what was sent', async () => {
    const { id } = await returnedAndMoved();
    const ids = async (who: string, query: string) =>
      (await listed(who, query)).data.map((row) => row.id);

    expect(await ids('developer', 'category=scope_choice')).toContain(id);
    expect(await ids('developer', 'category=finish_selection')).not.toContain(id);
    expect(await ids('developer', 'criticalToHandover=true')).not.toContain(id);
    expect(await ids('developer', 'criticalToHandover=false')).toContain(id);
    expect(await ids('manager', 'criticalToHandover=true')).toContain(id);

    // Page by page, by the date each row is shown with: every row once, in that order.
    const whole = await listed('developer', '');
    const walked: string[] = [];
    let cursor: string | null = null;
    do {
      const page: DecisionListResponse = (
        await call(
          'developer',
          'GET',
          `${DECISIONS}?limit=1${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`,
        )
      ).json<DecisionListResponse>();
      walked.push(...page.data.map((row) => row.id));
      cursor = page.page.nextCursor;
    } while (cursor !== null && walked.length <= whole.data.length);
    expect(walked).toEqual(whole.data.map((row) => row.id));
    expect(whole.data.find((row) => row.id === id)?.dueDate).toBe('2099-03-01');
  });
});
