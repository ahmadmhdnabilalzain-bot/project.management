import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { BlockerDetail, BlockerDirectory } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import { sql as dsql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AttachmentAccessPolicy } from '../src/modules/attachments/attachment.ports.js';
import {
  type BlockerFixture,
  type Company,
  principalOf,
  provisionBlockerFixture,
  role,
} from './support/blocker-fixture.js';
import { startBlockerApp } from './support/blocker-app.js';
import { createNode, ctxA, PROJECT_A1, TENANT_A } from './support/project-structure-fixture.js';

/** What the screens read besides the register: history, offered steps, names and files. */
let f: BlockerFixture;
let main: Company;
let sub: Company;
let consultant: Company;
let stranger: Company;
let gone: Company;
let other: Company;
let app: NestFastifyApplication;
let caller: Principal | undefined;
let activity: string;

const BASE = `/api/v1/projects/${PROJECT_A1}`;

const seat = async (company: Company): Promise<void> => {
  await f.db.adminExec(
    `insert into project_members (tenant_id, project_id, user_id, participant_id)
     select tenant_id, project_id, $2, id from participants
      where organisation_id = $1 and project_id = $3`,
    [company.orgId, company.userId, PROJECT_A1],
  );
};

beforeAll(async () => {
  f = await provisionBlockerFixture();
  main = await f.company('main_contractor');
  sub = await f.company('enabling_contractor');
  consultant = await f.company('lead_consultant');
  stranger = await f.company('commissioning_agent');
  gone = await f.company('supplier', { status: 'removed' });
  other = await f.company('enabling_contractor');
  for (const company of [main, sub, consultant]) await seat(company);
  const wbs = f.db.wbs;
  const root = await createNode(wbs, ctxA, PROJECT_A1, null, 'project', 'P');
  const pack = await createNode(wbs, ctxA, PROJECT_A1, root.id, 'package', 'AR');
  activity = (await createNode(wbs, ctxA, PROJECT_A1, pack.id, 'activity', 'AR10')).id;
  app = await startBlockerApp(f, () => caller);
});

afterAll(async () => {
  await app.close();
  await f.db.postgres.stop();
});

const asRole = (company: Company, ...roles: Parameters<typeof principalOf>[1]) => {
  caller = principalOf(company, roles.length > 0 ? roles : [role('project_manager')]);
};

async function raise(overrides: Record<string, unknown> = {}): Promise<string> {
  asRole(main);
  const response = await app.inject({
    method: 'POST',
    url: `${BASE}/blockers`,
    payload: {
      clientId: randomUUID(),
      ...f.raiseInput(main, sub, { neededBy: '2099-01-01' }),
      ...overrides,
    },
  });
  expect(response.statusCode).toBe(201);
  return response.json<{ blockerId: string }>().blockerId;
}

const step = (blockerId: string, name: string, version: number, payload: object = {}) =>
  app.inject({
    method: 'POST',
    url: `${BASE}/blockers/${blockerId}/${name}`,
    headers: { 'idempotency-key': `"${randomUUID()}"`, 'if-match': `"${String(version)}"` },
    payload,
  });

const detailOf = async (blockerId: string): Promise<BlockerDetail> => {
  const response = await app.inject({ method: 'GET', url: `${BASE}/blockers/${blockerId}` });
  expect(response.statusCode).toBe(200);
  return response.json<BlockerDetail>();
};

const directory = async (): Promise<BlockerDirectory> => {
  const response = await app.inject({ method: 'GET', url: `${BASE}/blocker-directory` });
  expect(response.statusCode).toBe(200);
  return response.json<BlockerDirectory>();
};

describe('one blocker with its life', () => {
  it('lists each step with its note, date and company, oldest first', async () => {
    const id = await raise();
    asRole(sub);
    expect(
      (await step(id, 'acknowledge', 1, { note: 'Crew booked', expectedClearDate: '2099-02-01' }))
        .statusCode,
    ).toBe(200);
    expect((await step(id, 'resolve', 2, { note: 'Done' })).statusCode).toBe(200);

    const { history } = await detailOf(id);

    expect(history.map((row) => [row.kind, row.byOrgId, row.note, row.clearDateAfter])).toEqual([
      ['raised', main.orgId, null, null],
      ['acknowledged', sub.orgId, 'Crew booked', '2099-02-01'],
      ['resolved', sub.orgId, 'Done', '2099-02-01'],
    ]);
  });

  it('offers each side its own steps and nothing it would be refused', async () => {
    const id = await raise();

    asRole(sub);
    const holder = await detailOf(id);
    asRole(main);
    const raiser = await detailOf(id);
    asRole(main, role('quantity_surveyor'));
    const reader = await detailOf(id);

    expect(holder.actions).toEqual(['acknowledge', 'resolve', 'redate']);
    expect(raiser.actions).toEqual(['escalate', 'cancel', 'reassign', 'edit']);
    expect(reader.actions).toEqual([]);
    // Every offered step is taken by the server: the list is the server's own rule.
    asRole(sub);
    expect((await step(id, 'resolve', 1)).statusCode).toBe(200);
    expect((await detailOf(id)).actions).toEqual([]);
    asRole(main);
    expect((await detailOf(id)).actions).toEqual(['confirm', 'reopen']);
  });

  it('does not offer a second acknowledgement', async () => {
    const id = await raise();
    asRole(sub);
    await step(id, 'acknowledge', 1);

    expect((await detailOf(id)).actions).toEqual(['resolve', 'redate']);
  });
});

describe('the directory', () => {
  it('names the companies, places and activities, and says who may raise where', async () => {
    asRole(main);

    const found = await directory();

    expect(found.me).toEqual({
      organisationId: main.orgId,
      placeRequired: false,
      oversees: true,
      canRaise: true,
    });
    expect(found.truncated).toBe(false);
    const names = new Map(found.companies.map((company) => [company.organisationId, company]));
    expect(names.get(sub.orgId)).toMatchObject({ nameEn: `Org ${sub.orgId}`, canBeNamed: true });
    // Removed and on no blocker it sees: not its to know.
    expect(names.has(gone.orgId)).toBe(false);
    expect(found.locations.map((place) => [place.code, place.canRaise])).toEqual([
      ['TA', true],
      ['TB', true],
    ]);
    expect(found.activities).toEqual([
      { id: activity, code: 'AR10', nameEn: expect.any(String) as string, nameAr: null },
    ]);
  });

  it('lists to a company only those it may name and those on blockers it sees', async () => {
    const recordOnly = await f.company('supplier', { accessMode: 'record_only' });
    const idle = await f.company('enabling_contractor');
    asRole(sub);
    const reader = (await directory()).companies.map((company) => company.organisationId);
    asRole(main);
    const overseer = (await directory()).companies.map((company) => company.organisationId);

    expect(overseer).toContain(recordOnly.orgId);
    expect(reader).toContain(idle.orgId);
    expect(reader).not.toContain(recordOnly.orgId);
    expect(reader).not.toContain(gone.orgId);
  });

  it('gives a reader who names nobody only the companies on its blockers', async () => {
    await raise();
    const idle = await f.company('enabling_contractor');
    asRole(main, role('quantity_surveyor'));

    const found = await directory();

    const listed = found.companies.map((company) => company.organisationId);
    expect(listed).toContain(sub.orgId);
    expect(listed).not.toContain(idle.orgId);
    expect(found.companies.every((company) => !company.canBeNamed)).toBe(true);
    expect(found.activities).toEqual([]);
  });

  it('refuses a record-only holder to a company the list does not offer it to', async () => {
    const authority = await f.company('authority', { accessMode: 'record_only' });
    asRole(sub);

    const response = await app.inject({
      method: 'POST',
      url: `${BASE}/blockers`,
      payload: {
        clientId: randomUUID(),
        ...f.raiseInput(sub, authority, { neededBy: '2099-01-01' }),
      },
    });

    expect(response.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
  });

  it('leaves out the places a location-limited user may not see', async () => {
    asRole(main, role('project_manager', { locationPrefixes: [f.towerAPath] }));

    const found = await directory();

    expect(found.locations.map((place) => place.code)).toEqual(['TA']);
  });

  it('says a reader cannot raise', async () => {
    asRole(main, role('quantity_surveyor'));

    const found = await directory();

    expect(found.me.canRaise).toBe(false);
    expect(found.locations.every((place) => !place.canRaise)).toBe(true);
  });

  it('is hidden without the view permission and from a company with no part', async () => {
    // A foreman raises from site and holds no `blocker:view`.
    asRole(main, role('foreman', { locationPrefixes: [f.towerAPath] }));
    const unpermitted = await app.inject({ method: 'GET', url: `${BASE}/blocker-directory` });
    caller = { ...principalOf(stranger, [role('project_manager')]), orgId: randomUUID() };
    const outsider = await app.inject({ method: 'GET', url: `${BASE}/blocker-directory` });

    expect(unpermitted.statusCode).toBe(404);
    expect(outsider.statusCode).toBe(404);
  });
});

describe('files of a blocker', () => {
  const engineer = () =>
    role('resident_engineer', { disciplines: ['MEP'], locationPrefixes: [f.towerAPath] });
  const access = async (
    company: Company,
    id: string,
    ...roles: Parameters<typeof principalOf>[1]
  ) => {
    const principal = principalOf(company, roles.length > 0 ? roles : [role('project_manager')]);
    const policy = app.get(AttachmentAccessPolicy, { strict: false });
    const who = { tenantId: TENANT_A, projectId: PROJECT_A1, userId: company.userId, principal };
    const record = { recordType: 'blocker', recordId: id };
    return {
      add: await policy.canAttach(who, record),
      view: await policy.canView(who, record),
    };
  };

  it('are added and read by the two sides and the client side, and by nobody else', async () => {
    const id = await raise();

    expect(await access(main, id)).toEqual({ add: true, view: true });
    expect(await access(sub, id)).toEqual({ add: true, view: true });
    expect(await access(consultant, id, engineer())).toMatchObject({ view: true });
    expect(await access(other, id)).toEqual({ add: false, view: false });
    expect(await access(main, randomUUID())).toEqual({ add: false, view: false });
  });

  it('follow the reader’s place and trade like the blocker itself', async () => {
    const id = await raise({ locationId: f.towerB });
    const limited = role('project_manager', { locationPrefixes: [f.towerAPath] });
    const unplaced = await raise();
    const trade = role('project_manager', { disciplines: ['MEP'] });

    expect(await access(main, id, limited)).toEqual({ add: false, view: false });
    // A blocker without a discipline concerns a discipline-limited role too.
    expect(await access(main, unplaced, trade)).toEqual({ add: true, view: true });
  });
});

describe('a closed blocker', () => {
  const who = (company: Company) => ({
    tenantId: TENANT_A,
    projectId: PROJECT_A1,
    userId: company.userId,
    principal: principalOf(company, [role('project_manager')]),
  });

  it('keeps its files and takes no new one', async () => {
    const id = await raise();
    const policy = app.get(AttachmentAccessPolicy, { strict: false });
    const record = { recordType: 'blocker', recordId: id };
    asRole(sub);
    expect((await step(id, 'resolve', 1)).statusCode).toBe(200);
    expect(await policy.takesFiles(who(main), record)).toBe(true);

    asRole(main);
    expect((await step(id, 'confirm', 2)).statusCode).toBe(200);

    expect(await policy.takesFiles(who(main), record)).toBe(false);
    expect(await policy.canView(who(main), record)).toBe(true);
  });

  it('takes none either once cancelled', async () => {
    const id = await raise();
    asRole(main);
    expect((await step(id, 'cancel', 1, { reason: 'Raised twice' })).statusCode).toBe(200);

    const policy = app.get(AttachmentAccessPolicy, { strict: false });

    expect(await policy.takesFiles(who(main), { recordType: 'blocker', recordId: id })).toBe(false);
  });
});

describe('the names and files of one blocker', () => {
  it('names the companies it refers to and the company of each file', async () => {
    const id = await raise();
    await f.db.adminExec(
      `insert into attachments (id, tenant_id, project_id, record_type, record_id, original_filename,
         declared_content_type, size_bytes, storage_key, uploaded_by)
       values ($1, $2, $3, 'blocker', $4, 'ceiling.jpg', 'image/jpeg', 12, $5, $6)`,
      [randomUUID(), TENANT_A, PROJECT_A1, id, randomUUID(), sub.userId],
    );
    asRole(main, role('quantity_surveyor'));

    const found = await detailOf(id);

    expect(found.files.map((file) => file.byOrgId)).toEqual([sub.orgId]);
    expect(found.companies.map((company) => company.organisationId).sort()).toEqual(
      [main.orgId, sub.orgId].sort(),
    );
  });
});

describe('editing an open blocker', () => {
  const patch = (id: string, version: number, payload: object) =>
    app.inject({
      method: 'PATCH',
      url: `${BASE}/blockers/${id}`,
      headers: { 'if-match': `"${String(version)}"` },
      payload,
    });

  it('changes the words, the impact and the place, and says so in the history', async () => {
    const id = await raise();
    asRole(main);

    const edited = await patch(id, 1, {
      titleAr: 'السقف غير جاهز',
      impactLevel: 'stopped',
      locationId: f.towerB,
      crewIdleCount: 6,
      estimatedDelayDays: 2.5,
    });

    expect(edited.statusCode).toBe(200);
    expect(edited.headers.etag).toBe('"2"');
    expect(await detailOf(id)).toMatchObject({
      titleEn: 'Ceiling not ready',
      titleAr: 'السقف غير جاهز',
      impactLevel: 'stopped',
      locationId: f.towerB,
      crewIdleCount: 6,
      estimatedDelayDays: 2.5,
      neededBy: '2099-01-01',
      rowVersion: 2,
      history: [{ kind: 'raised' }, { kind: 'note', byOrgId: main.orgId }],
    });
  });

  it('refuses a stale version, a price, no title and a closed blocker', async () => {
    const id = await raise();
    asRole(main);

    const money = await patch(id, 1, { description: 'Costs AED 9,000 a day' });
    const untitled = await patch(id, 1, { titleEn: null });
    const placeless = await patch(id, 1, { locationId: null });
    expect((await patch(id, 1, { impactLevel: 'low' })).statusCode).toBe(200);
    const stale = await patch(id, 1, { impactLevel: 'high' });
    expect((await step(id, 'cancel', 2, { reason: 'Raised twice' })).statusCode).toBe(200);
    const closed = await patch(id, 3, { impactLevel: 'high' });

    expect(money.json()).toMatchObject({ code: 'MONEY_IN_TEXT' });
    expect(untitled.statusCode).toBe(400);
    expect(placeless.statusCode).toBe(400);
    expect(stale.json()).toMatchObject({ code: 'STALE_VERSION' });
    expect(closed.json()).toMatchObject({ code: 'BLOCKER_NOT_OPEN' });
  });

  it('stays closed after a reassignment cleared the acknowledgement', async () => {
    const id = await raise();
    asRole(sub);
    expect((await step(id, 'acknowledge', 1)).statusCode).toBe(200);
    asRole(main);
    const moved = await step(id, 'reassign', 2, {
      blockingOrgId: other.orgId,
      reason: 'Their scope',
    });
    expect(moved.statusCode).toBe(200);
    expect((await detailOf(id)).acknowledgedAt).toBeNull();

    const late = await patch(id, 3, { description: 'Something else now' });

    expect(late.statusCode).toBe(409);
    expect((await detailOf(id)).actions).not.toContain('edit');
  });

  // The database holds the same rule, whatever route is written next: asked as `pm_app`, by the
  // raising company and by the client side, each under its own row security.
  it.each(['acknowledged', 'cancelled'] as const)(
    'is refused by the database itself once %s',
    async (state) => {
      const id = await raise();
      asRole(state === 'cancelled' ? main : sub);
      const moved =
        state === 'cancelled'
          ? await step(id, 'cancel', 1, { reason: 'Raised twice' })
          : await step(id, 'acknowledge', 1);
      expect(moved.statusCode).toBe(200);
      const write = (who: Company) =>
        f.db.database.withScope(
          { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: who.orgId },
          (tx) => tx.execute(dsql`update blockers set description = 'x' where id = ${id}`),
        );

      for (const who of [main, consultant]) {
        await expect(write(who)).rejects.toMatchObject({
          cause: { message: expect.stringContaining('can no longer be edited') as string },
        });
      }
    },
  );

  it('refuses a new place outside the places of the caller’s role', async () => {
    const id = await raise();
    asRole(main, role('project_manager', { locationPrefixes: [f.towerAPath] }));

    const outside = await patch(id, 1, { locationId: f.towerB });

    expect(outside.statusCode).toBe(403);
    expect((await detailOf(id)).locationId).toBe(f.towerA);
  });

  it.each([
    ['set a date', 'redate', { expectedClearDate: '2099-03-01' }],
    ['cleared it and was told it had not', 'resolve', {}],
  ])('stays closed once the holding company has %s', async (_act, name, payload) => {
    const id = await raise();
    asRole(sub);
    expect((await step(id, name, 1, payload)).statusCode).toBe(200);
    asRole(main);
    let version = 2;
    if (name === 'resolve') {
      expect((await step(id, 'reopen', version, { note: 'Still blocked' })).statusCode).toBe(200);
      version += 1;
    }

    const late = await patch(id, version, { description: 'Something else now' });

    expect(late.statusCode).toBe(409);
    expect((await detailOf(id)).actions).not.toContain('edit');
    await expect(
      f.db.database.withScope(
        { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: main.orgId },
        (tx) => tx.execute(dsql`update blockers set description = 'x' where id = ${id}`),
      ),
    ).rejects.toMatchObject({
      cause: { message: expect.stringContaining('can no longer be edited') as string },
    });
  });

  it('closes once the holding company has acknowledged', async () => {
    const id = await raise();
    asRole(sub);
    expect((await step(id, 'acknowledge', 1)).statusCode).toBe(200);
    asRole(main);

    const late = await patch(id, 2, { description: 'Something else now' });

    expect(late.statusCode).toBe(409);
    expect((await detailOf(id)).actions).not.toContain('edit');
  });

  it('is not the holding side’s, nor a reader’s', async () => {
    const id = await raise();

    asRole(sub);
    const holder = await patch(id, 1, { impactLevel: 'low' });
    asRole(main, role('quantity_surveyor'));
    const reader = await patch(id, 1, { impactLevel: 'low' });

    expect(holder.statusCode).toBe(403);
    expect(reader.statusCode).toBe(403);
  });
});

describe('the place and trade filters', () => {
  const listed = async (query: string): Promise<string[]> => {
    asRole(main);
    const response = await app.inject({
      method: 'GET',
      url: `${BASE}/blockers?limit=100&${query}`,
    });
    expect(response.statusCode).toBe(200);
    return response.json<{ items: { id: string }[] }>().items.map((item) => item.id);
  };

  it('take a place with everything under it, and one trade', async () => {
    const building = await createNode(f.db.locations, ctxA, PROJECT_A1, f.towerA, 'building', 'B1');
    const inside = await raise({ locationId: building.id, discipline: 'MEP' });
    const elsewhere = await raise({ locationId: f.towerB });

    const tower = await listed(`locationId=${f.towerA}`);

    expect(tower).toContain(inside);
    expect(tower).not.toContain(elsewhere);
    expect(await listed('discipline=MEP')).toEqual([inside]);
    expect((await directory()).disciplines).toEqual(['MEP']);
    expect(await listed(`locationId=${randomUUID()}`)).toEqual([]);
  });
});

describe('the words of the list filter', () => {
  it('are refused with a NUL character, which the database cannot take', async () => {
    asRole(main);

    const response = await app.inject({ method: 'GET', url: `${BASE}/blockers?q=ab%00cd` });

    expect(response.statusCode).toBe(400);
    expect(response.json<{ code: string }>().code).toBe('VALIDATION_FAILED');
  });
});
