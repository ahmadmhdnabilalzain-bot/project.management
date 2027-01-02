import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeAuthApps } from './support/auth-session-harness.js';
import { issueDrawing } from './support/tender-drawings.js';
import {
  draft,
  type Member,
  ownerTender,
  PROJECT,
  provisionTenderWorld,
  subcontract,
  TENANT,
  tendersUrl,
  type TenderWorld,
  writeHeaders,
} from './support/tender-world.js';

/** Issuing an owner tender: what must be there, and that nothing changes afterwards. */
let world: TenderWorld;
let consultant: Member;
let developer: Member;
let drawing: string;
let bidder: string;

beforeAll(async () => {
  world = await provisionTenderWorld('design');
  ({ consultant, developer } = world.members);
  drawing = await issueDrawing(world, consultant.participantId);
  bidder = randomUUID();
  await world.run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Gulf Builders', '{main_contractor}')`,
    [bidder, TENANT],
  );
});

afterAll(async () => {
  await closeAuthApps();
  await world.stop();
});

const one = (id: string, part = '') => `${tendersUrl()}/${id}${part}`;

interface Tender {
  id: string;
  rowVersion: number;
  status: string;
  ref: string | null;
}

const call = (
  member: Member,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  body?: object,
  headers: Record<string, string> = {},
) => member.browser.request(method, url, writeHeaders(headers), undefined, body);

const ifMatch = (version: number) => ({ 'if-match': `"${String(version)}"` });

const issue = (member: Member, id: string, version: number, key: string = randomUUID()) =>
  call(member, 'POST', one(id, '/issue'), undefined, {
    ...ifMatch(version),
    'idempotency-key': `"${key}"`,
  });

interface Package {
  settings?: object;
  items?: string[];
  criteria?: object[];
  boqItems?: object[];
  invite?: boolean;
}

const COMPLETE = (): Required<Package> => ({
  settings: { bidDeadline: '2031-03-15T08:00:00.000Z', bidValidityDays: 90 },
  items: [drawing],
  criteria: [{ kind: 'technical', labelEn: 'Method', maxScore: 10, weightPct: 100 }],
  boqItems: [{ itemNo: '1', descriptionEn: 'Blockwork', uom: 'm2', quantity: '10' }],
  invite: true,
});

/** A draft with everything an issue needs, less what the test takes away. */
async function prepared(overrides: Package = {}): Promise<Tender> {
  const pack = { ...COMPLETE(), ...overrides };
  const created = await draft(consultant, ownerTender(developer.participantId));
  expect(created.statusCode, created.body).toBe(201);
  const id = created.json<Tender>().id;
  let version = 1;
  const write = async (method: 'PUT' | 'PATCH', part: string, body: object) => {
    const response = await call(consultant, method, one(id, part), body, ifMatch(version));
    expect(response.statusCode, response.body).toBe(200);
    version = response.json<Tender>().rowVersion;
  };
  await write('PATCH', '', pack.settings);
  await write('PUT', '/criteria', { criteria: pack.criteria });
  await write('PUT', '/boq-items', { items: pack.boqItems });
  await write('PUT', '/items', {
    items: pack.items.map((drawingRevisionId) => ({ drawingRevisionId })),
  });
  if (pack.invite) {
    const invited = await call(
      consultant,
      'POST',
      one(id, '/invitations'),
      { bidderOrgId: bidder },
      { 'idempotency-key': `"${randomUUID()}"` },
    );
    expect(invited.statusCode, invited.body).toBe(201);
    // Who is invited is part of the package: the version moved with it.
    version += 1;
  }
  return { id, rowVersion: version, status: 'draft', ref: null };
}

describe('the drawings of a package', () => {
  it('are refused when not issued for tender', async () => {
    const forConstruction = await issueDrawing(world, consultant.participantId, 'IFC');
    const { id, rowVersion } = await prepared({ items: [] });

    const response = await call(
      consultant,
      'PUT',
      one(id, '/items'),
      { items: [{ drawingRevisionId: forConstruction }] },
      ifMatch(rowVersion),
    );

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'ITEM_NOT_ISSUED_FOR_TENDER' });
  });

  it('are checked again at issue: one withdrawn since it was picked stops it', async () => {
    const withdrawn = await issueDrawing(world, consultant.participantId);
    const tender = await prepared({ items: [withdrawn] });
    await world.run(
      `update drawing_revisions set container = 'archived', archive_reason = 'withdrawn'
        where id = $1`,
      [withdrawn],
    );

    const response = await issue(consultant, tender.id, tender.rowVersion);

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'ITEM_NOT_ISSUED_FOR_TENDER' });
  });

  it('are refused when the caller cannot see them', async () => {
    const { id, rowVersion } = await prepared({ items: [] });

    const response = await call(
      consultant,
      'PUT',
      one(id, '/items'),
      { items: [{ drawingRevisionId: randomUUID() }] },
      ifMatch(rowVersion),
    );

    expect(response.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
  });
});

describe('issuing', () => {
  it('gives the tender a number, freezes the package and moves the project to tender', async () => {
    const tender = await prepared();

    const response = await issue(consultant, tender.id, tender.rowVersion);

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ status: 'issued', ref: 'TND-TWR-0001' });
    const items = await world.run(
      `select i.drawing_revision_id, i.file_sha256 from tender_issue_items i
        join tender_issues t on t.id = i.issue_id where t.tender_id = $1 and t.issue_no = 0`,
      [tender.id],
    );
    expect(items).toEqual([{ drawing_revision_id: drawing, file_sha256: null }]);
    const [project] = await world.run(`select stage from projects where id = $1`, [PROJECT]);
    expect(project).toEqual({ stage: 'tender' });
  });

  it('answers a repeated request with the same tender', async () => {
    const tender = await prepared();
    const key = randomUUID();

    const first = await issue(consultant, tender.id, tender.rowVersion, key);
    const again = await issue(consultant, tender.id, tender.rowVersion, key);

    expect(again.statusCode, again.body).toBe(200);
    expect(again.json()).toEqual(first.json());
  });

  it.each([
    ['no drawing', { items: [] }],
    ['no criterion', { criteria: [] }],
    ['no bill', { boqItems: [] }],
    ['no invitation', { invite: false }],
    ['no bid deadline', { settings: { bidValidityDays: 90 } }],
    ['no bid validity', { settings: { bidDeadline: '2031-03-15T08:00:00.000Z' } }],
    [
      'a deadline already past',
      { settings: { bidDeadline: '2020-03-15T08:00:00.000Z', bidValidityDays: 90 } },
    ],
    [
      'weighted scoring without weights',
      {
        settings: {
          bidDeadline: '2031-03-15T08:00:00.000Z',
          bidValidityDays: 90,
          evaluationMethod: 'weighted',
        },
      },
    ],
    [
      'a bond without its percentage',
      {
        settings: {
          bidDeadline: '2031-03-15T08:00:00.000Z',
          bidValidityDays: 90,
          bidSecurityRequired: true,
        },
      },
    ],
  ])('is refused with %s', async (_name, missing) => {
    const tender = await prepared(missing);

    const response = await issue(consultant, tender.id, tender.rowVersion);

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'TENDER_PACKAGE_EMPTY' });
  });

  it('is not for the employer, and does not exist for anyone else', async () => {
    const tender = await prepared();

    expect((await issue(developer, tender.id, tender.rowVersion)).statusCode).toBe(403);
    for (const key of ['pmc', 'runner', 'otherContractor'] as const) {
      const response = await issue(world.members[key], tender.id, tender.rowVersion);
      expect(response.statusCode, key).toBe(404);
    }
  });
});

/** Resolves once this many database sessions are waiting for a lock. */
const waitingForALock = (sessions: number) =>
  expect
    .poll(async () => {
      const [row] = await world.run<{ waiting: number }>(
        `select count(*)::int as waiting from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`,
      );
      return row?.waiting;
    })
    .toBe(sessions);

describe('a save and an issue at the same moment', () => {
  it.each([
    ['the settings', 'PATCH', '', () => ({ bidValidityDays: 120 })],
    ['the criteria', 'PUT', '/criteria', () => ({ criteria: COMPLETE().criteria })],
    ['the bill', 'PUT', '/boq-items', () => ({ items: COMPLETE().boqItems })],
    ['the drawings', 'PUT', '/items', () => ({ items: [{ drawingRevisionId: drawing }] })],
  ] as const)(
    'of %s: the issue goes through and the save is told',
    async (_, method, part, body) => {
      const tender = await prepared();
      const holder = await world.fixture.adminPool.connect();
      const both = await (async () => {
        try {
          // The issue queues first for the tender's row, the save behind it.
          await holder.query('begin');
          await holder.query('select id from tenders where id = $1 for update', [tender.id]);
          const issuing = issue(consultant, tender.id, tender.rowVersion).then((answer) => answer);
          await waitingForALock(1);
          const saving = call(
            consultant,
            method,
            one(tender.id, part),
            body(),
            ifMatch(tender.rowVersion),
          ).then((answer) => answer);
          await waitingForALock(2);
          await holder.query('commit');
          return { issuing, saving };
        } finally {
          holder.release();
        }
      })();

      const [issued, saved] = await Promise.all([both.issuing, both.saving]);

      expect(issued.statusCode, issued.body).toBe(200);
      expect(saved.statusCode, saved.body).toBe(422);
      expect(saved.json()).toMatchObject({ code: 'TENDER_NOT_DRAFT' });
    },
  );
});

describe('an issued tender', () => {
  let tender: Tender;
  beforeAll(async () => {
    const prepare = await prepared();
    tender = (await issue(consultant, prepare.id, prepare.rowVersion)).json<Tender>();
  });

  it.each([
    ['PATCH', '', { titleEn: 'Another' }],
    ['PUT', '/criteria', { criteria: [] }],
    ['PUT', '/boq-items', { items: [] }],
    ['PUT', '/items', { items: [] }],
  ] as const)('refuses %s%s', async (method, part, body) => {
    const response = await call(
      consultant,
      method,
      one(tender.id, part),
      body,
      ifMatch(tender.rowVersion),
    );

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'TENDER_NOT_DRAFT' });
  });

  it('takes no further invitation and gives none up', async () => {
    const [{ id: invitationId } = { id: '' }] = await world.run<{ id: string }>(
      `select id from tender_invitations where tender_id = $1`,
      [tender.id],
    );

    const added = await call(
      consultant,
      'POST',
      one(tender.id, '/invitations'),
      { bidderOrgId: bidder },
      { 'idempotency-key': `"${randomUUID()}"` },
    );
    const removed = await call(
      consultant,
      'DELETE',
      one(tender.id, `/invitations/${invitationId}`),
    );

    expect(added.json()).toMatchObject({ code: 'TENDER_NOT_DRAFT' });
    expect(removed.json()).toMatchObject({ code: 'TENDER_NOT_DRAFT' });
  });

  it('cannot be issued again', async () => {
    const response = await issue(consultant, tender.id, tender.rowVersion);

    expect(response.json()).toMatchObject({ code: 'TENDER_NOT_DRAFT' });
  });

  it.each([
    'delete from tender_criteria where tender_id = $1',
    'delete from tender_boq_items where tender_id = $1',
    'delete from tender_invitations where tender_id = $1',
    'delete from tender_draft_items where tender_id = $1',
    `update tenders set title_en = 'x' where id = $1`,
    `update tenders set status = 'draft' where id = $1`,
    'delete from tender_issue_items where issue_id in (select id from tender_issues where tender_id = $1)',
  ])('is frozen in the database against: %s', async (statement) => {
    await expect(world.run(statement, [tender.id])).rejects.toMatchObject({
      code: expect.stringMatching(/^(23514|42501)$/) as string,
    });
  });
});

describe("a main contractor's subcontract tender", () => {
  it('is issued without a number and moves no stage', async () => {
    const { runner } = world.members;
    const before = await world.run(`select stage from projects where id = $1`, [PROJECT]);
    const sheet = await issueDrawing(world, runner.participantId);
    const id = (await draft(runner, subcontract(runner))).json<Tender>().id;
    let version = 1;
    for (const [method, part, body] of [
      ['PATCH', '', COMPLETE().settings],
      ['PUT', '/criteria', { criteria: COMPLETE().criteria }],
      ['PUT', '/items', { items: [{ drawingRevisionId: sheet }] }],
    ] as const) {
      const response = await call(runner, method, one(id, part), body, ifMatch(version));
      expect(response.statusCode, response.body).toBe(200);
      version = response.json<Tender>().rowVersion;
    }
    await call(
      runner,
      'POST',
      one(id, '/invitations'),
      { bidderOrgId: bidder },
      { 'idempotency-key': `"${randomUUID()}"` },
    );

    const response = await issue(runner, id, version + 1);

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ status: 'issued', ref: null });
    expect(await world.run(`select stage from projects where id = $1`, [PROJECT])).toEqual(before);
    expect((await consultant.browser.request('GET', one(id))).statusCode).toBe(404);
  });
});

const criterion = (weightPct: number, isPassFail = false) => ({
  kind: 'technical',
  labelEn: 'Method',
  maxScore: 10,
  weightPct,
  isPassFail,
});

const missing = (response: Awaited<ReturnType<typeof issue>>) =>
  response.json<{ errors?: { path: string }[] }>().errors?.map((error) => error.path);

describe('the weights of the announced criteria', () => {
  it.each([
    ['fall short of', [criterion(40), criterion(50)]],
    ['pass', [criterion(60), criterion(50)]],
    ['are nothing beside a pass or fail one', [criterion(0), criterion(0, true)]],
  ])('stop an issue when they %s 100', async (_, criteria) => {
    const tender = await prepared({ criteria });

    const response = await issue(consultant, tender.id, tender.rowVersion);

    expect(response.statusCode, response.body).toBe(422);
    expect(missing(response)).toEqual(['criteriaWeights']);
  });

  it.each([
    ['add up to 100', [criterion(60), criterion(40), criterion(0, true)]],
    ['are all pass or fail', [criterion(0, true), criterion(0, true)]],
  ])('allow an issue when the criteria %s', async (_, criteria) => {
    const tender = await prepared({ criteria });

    const response = await issue(consultant, tender.id, tender.rowVersion);

    expect(response.statusCode, response.body).toBe(200);
  });
});

describe('an invited company that has since been removed', () => {
  it('stops the issue until its invitation is taken back', async () => {
    const tender = await prepared();
    const removed = (at: string) =>
      world.run(`update organisations set deleted_at = ${at} where id = $1`, [bidder]);
    await removed('now()');

    const response = await issue(consultant, tender.id, tender.rowVersion);

    await removed('null');
    expect(response.statusCode, response.body).toBe(422);
    expect(missing(response)).toEqual(['removedInvitations']);
  });
});

describe('a bill of the largest size', () => {
  const words = (start: string, length: number) => start.repeat(length).slice(0, length);
  const line = (index: number) => ({
    itemNo: `${String(index)}.01`,
    section: words('Substructure ', 60),
    descriptionEn: words('Reinforced concrete to footings, as drawn. ', 400),
    descriptionAr: words('خرسانة مسلحة للقواعد حسب الرسومات. ', 400),
    uom: 'm3',
    quantity: '125.5',
  });
  const items = Array.from({ length: 2000 }, (_, index) => line(index));

  it('is taken, in two languages', async () => {
    const tender = await prepared();
    expect(Buffer.byteLength(JSON.stringify({ items }))).toBeGreaterThan(1_048_576);

    const response = await call(
      consultant,
      'PUT',
      one(tender.id, '/boq-items'),
      { items },
      ifMatch(tender.rowVersion),
    );

    expect(response.statusCode, response.body.slice(0, 500)).toBe(200);
  });

  it('is the only body allowed to be that large', async () => {
    const tender = await prepared();

    const response = await call(
      consultant,
      'PUT',
      one(tender.id, '/criteria'),
      { criteria: [criterion(100)], padding: 'x'.repeat(1_100_000) },
      ifMatch(tender.rowVersion),
    );

    expect(response.statusCode).toBe(413);
  });
});

describe('the weight of a pass or fail criterion', () => {
  it('is nothing: one with a weight is refused when it is saved', async () => {
    const tender = await prepared();

    const response = await call(
      consultant,
      'PUT',
      one(tender.id, '/criteria'),
      { criteria: [criterion(60), criterion(40, true)] },
      ifMatch(tender.rowVersion),
    );

    expect(response.statusCode, response.body).toBe(400);
    expect(response.body).toContain('weightPct');
  });

  it('is nothing in the database either', async () => {
    const tender = await prepared();

    await expect(
      world.run('update tender_criteria set is_pass_fail = true where tender_id = $1', [tender.id]),
    ).rejects.toMatchObject({ constraint: 'tender_criteria_pass_fail_weight' });
  });
});

describe('who is invited is part of what is issued', () => {
  it.each(['invites', 'takes back an invitation'])(
    'so an issue with the version read before someone %s is refused',
    async (what) => {
      const tender = await prepared({ invite: what !== 'invites' });
      if (what === 'invites') {
        await call(
          consultant,
          'POST',
          one(tender.id, '/invitations'),
          { bidderOrgId: bidder },
          { 'idempotency-key': `"${randomUUID()}"` },
        );
      } else {
        // A second company stays, so that only the version can stand in the way of the issue.
        const other = randomUUID();
        await world.run(
          `insert into organisations (id, tenant_id, legal_name_en, party_types)
           values ($1, $2, 'Marina Works', '{main_contractor}')`,
          [other, TENANT],
        );
        await call(
          consultant,
          'POST',
          one(tender.id, '/invitations'),
          { bidderOrgId: other },
          { 'idempotency-key': `"${randomUUID()}"` },
        );
        tender.rowVersion += 1;
        const [row] = await world.run<{ id: string }>(
          'select id from tender_invitations where tender_id = $1 and bidder_org_id = $2',
          [tender.id, bidder],
        );
        const removed = await call(
          consultant,
          'DELETE',
          one(tender.id, `/invitations/${row?.id ?? ''}`),
        );
        expect(removed.statusCode, removed.body).toBe(200);
      }

      const response = await issue(consultant, tender.id, tender.rowVersion);

      expect(response.statusCode, response.body).toBe(409);
      expect(response.json()).toMatchObject({ code: 'STALE_VERSION' });
    },
  );
});

describe('the large body of a bill', () => {
  /** Not JSON: a server that read it would answer 400. */
  const unread = 'x'.repeat(2_000_000);

  it.each([
    ['nobody signed in', {}],
    ['a made-up session', { cookie: '__Host-pm_sid=nobody' }],
  ])('is not read for %s', async (_, headers) => {
    const tender = await prepared();

    const response = await world.app.app.inject({
      method: 'PUT',
      url: one(tender.id, '/boq-items'),
      headers: { ...writeHeaders(), 'content-type': 'application/json', ...headers },
      payload: unread,
    });

    expect(response.statusCode, response.body).toBe(401);
    expect(response.headers['content-type']).toContain('application/problem+json');
  });
});
