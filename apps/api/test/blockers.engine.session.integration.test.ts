import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

/**
 * A blocker on the approval engine (design `blocker-register.md` sections 4 and 7): signed-in
 * people, the real engine and tables.
 */
let fixture: MigratedPostgres;
let app: StartedAuthApp;
let raiser: Person;
let holder: Person;
let third: Person;

const TENANT = randomUUID();
const PROJECT = randomUUID();
const LOCATION = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}/blockers`;

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'Work', 'contract', $3)`,
    [TENANT, PROJECT, randomUUID()],
  );
  const people = seatsOn(run, TENANT);
  raiser = await people.seat(PROJECT);
  holder = await people.seat(PROJECT);
  third = await people.seat(PROJECT);
  await run(
    `insert into location_nodes
       (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
     values ($1, $2, $3, 'plot', 'TA', 'Tower A', '/TA', 0, $4, $4)`,
    [LOCATION, TENANT, PROJECT, raiser.userId],
  );
  app = await startAuthApp({}, undefined, fixture.createAppDatabase(4));
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

const signedIn = async (person: Person): Promise<Browser> => {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return browser;
};

const send = (browser: Browser, url: string, payload: object, ifMatch?: string) =>
  browser.request(
    'POST',
    url,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      'idempotency-key': `"${randomUUID()}"`,
      ...(ifMatch === undefined ? {} : { 'if-match': ifMatch }),
    },
    undefined,
    payload,
  );

async function raised(browser: Browser): Promise<string> {
  const created = await send(browser, BASE, {
    clientId: randomUUID(),
    blockedOrgId: raiser.organisationId,
    blockingOrgId: holder.organisationId,
    reasonCategory: 'preceding_work',
    titleEn: 'Ceiling not ready',
    locationId: LOCATION,
    neededBy: '2099-01-01',
    impactLevel: 'high',
    source: { kind: 'manual' },
  });
  expect(created.statusCode, created.body).toBe(201);
  return created.json<{ blockerId: string }>().blockerId;
}

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

interface StepRow {
  readonly id: string;
  readonly step_key: string;
  readonly status: string;
  readonly cycle: number;
  readonly row_version: number;
  readonly instance_status: string;
}

/** The steps of the live instance of a blocker, latest cycle last. */
const stepsOf = async (blockerId: string): Promise<StepRow[]> => {
  const { rows } = await run(
    `select s.id, s.step_key, s.status, s.cycle, s.row_version, i.status as instance_status
       from blockers b
       join workflow_instance i on i.id = b.workflow_instance_id
       join workflow_step s on s.instance_id = i.id
      where b.id = $1
      order by s.cycle, s.stage_index`,
    [blockerId],
  );
  return rows as StepRow[];
};

/** The step at `index`, which the test knows is there. */
const stepAt = async (blockerId: string, index = 0): Promise<StepRow> => {
  const step = (await stepsOf(blockerId))[index];
  if (step === undefined) throw new Error('The blocker has no such step.');
  return step;
};

const shown = async (blockerId: string) =>
  (await stepsOf(blockerId)).map((step) => `${String(step.cycle)}.${step.step_key}:${step.status}`);

const act = async (person: Person, id: string, step: string, version: number, body = {}) =>
  send(await signedIn(person), `${BASE}/${id}/${step}`, body, `"${String(version)}"`);

const ok = async (response: ReturnType<typeof act>) => {
  const done = await response;
  expect(done.statusCode, done.body).toBe(200);
  return done.json<{ status: string; rowVersion: number }>();
};

const decideStep = async (person: Person, step: StepRow, body: object) =>
  send(
    await signedIn(person),
    `/api/v1/projects/${PROJECT}/workflow/steps/${step.id}/decisions`,
    body,
    `"${String(step.row_version)}"`,
  );

describe('a blocker on the approval engine', () => {
  it('is raised with a clear step that the holder clears and the raiser confirms', async () => {
    const id = await raised(await signedIn(raiser));
    expect(await shown(id)).toEqual(['1.clear:open', '1.confirm:pending']);

    await ok(act(holder, id, 'resolve', 1));
    expect(await shown(id)).toEqual(['1.clear:decided', '1.confirm:open']);

    const closed = await ok(act(raiser, id, 'confirm', 2));
    expect(closed).toMatchObject({ status: 'closed', rowVersion: 3 });
    expect((await stepsOf(id))[0]?.instance_status).toBe('closed');
  });

  it('goes round again when the raiser says it is not cleared', async () => {
    const id = await raised(await signedIn(raiser));
    await ok(act(holder, id, 'resolve', 1));

    await ok(act(raiser, id, 'reopen', 2, { note: 'Still wet', lang: 'en' }));
    expect(await shown(id)).toEqual([
      '1.clear:decided',
      '1.confirm:decided',
      '2.clear:open',
      '2.confirm:pending',
    ]);

    await ok(act(holder, id, 'resolve', 3));
    const { rows } = await run(
      `select kind, note from blocker_updates where blocker_id = $1 order by at, id`,
      [id],
    );
    expect(rows.map((row) => (row as { kind: string }).kind)).toEqual([
      'raised',
      'resolved',
      'reopened',
      'resolved',
    ]);
  });

  it('is withdrawn with a cancel', async () => {
    const id = await raised(await signedIn(raiser));

    await ok(act(raiser, id, 'cancel', 1, { reason: 'Error' }));

    expect((await stepsOf(id))[0]?.instance_status).toBe('closed');
  });

  it('starts a linked instance when it is handed to another company', async () => {
    const id = await raised(await signedIn(raiser));
    const first = (await stepAt(id)).id;

    await ok(
      act(raiser, id, 'reassign', 1, { blockingOrgId: third.organisationId, reason: 'Theirs' }),
    );

    expect((await stepAt(id)).id).not.toBe(first);
    await ok(act(third, id, 'resolve', 2));
  });

  it('lets somebody given the role after the raise clear it', async () => {
    const id = await raised(await signedIn(raiser));
    const later = await seatsOn(run, TENANT).colleague(PROJECT, holder);

    await ok(act(later, id, 'resolve', 1));
  });

  it('takes the clearing decision on the engine route, and writes the blocker', async () => {
    const id = await raised(await signedIn(raiser));
    const clear = await stepAt(id);

    const decided = await decideStep(holder, clear, { outcome: 'approved' });

    expect(decided.statusCode, decided.body).toBe(200);
    const read = await (await signedIn(raiser)).request('GET', `${BASE}/${id}`, {});
    expect(read.json()).toMatchObject({ status: 'resolved', rowVersion: 2 });
  });

  it('refuses the raiser the clearing decision on the engine route', async () => {
    const id = await raised(await signedIn(raiser));
    const clear = await stepAt(id);

    const refused = await decideStep(raiser, clear, { outcome: 'approved' });

    expect([403, 404]).toContain(refused.statusCode);
  });

  it('sends a blocker round again only through its own route', async () => {
    const id = await raised(await signedIn(raiser));
    await ok(act(holder, id, 'resolve', 1));
    const confirm = await stepAt(id, 1);

    const refused = await decideStep(raiser, confirm, { outcome: 'rejected', comment: 'No' });

    expect(refused.statusCode, refused.body).toBe(409);
    expect(await shown(id)).toEqual(['1.clear:decided', '1.confirm:open']);
  });

  it('refuses a resolve after the holder answered "not ours"', async () => {
    const id = await raised(await signedIn(raiser));
    const clear = await stepAt(id);
    const said = await decideStep(holder, clear, { outcome: 'rejected', comment: 'Not ours' });
    expect(said.statusCode, said.body).toBe(200);

    const resolved = await act(holder, id, 'resolve', 1);

    expect(resolved.statusCode, resolved.body).toBe(409);
  });

  it('offers no resolve after "not ours", to the holder or anybody else of it', async () => {
    const id = await raised(await signedIn(raiser));
    const offered = async () =>
      (await (await signedIn(holder)).request('GET', `${BASE}/${id}`, {})).json<{
        actions: string[];
      }>().actions;
    expect(await offered()).toContain('resolve');

    await decideStep(holder, await stepAt(id), { outcome: 'rejected', comment: 'Not ours' });

    expect(await offered()).not.toContain('resolve');
    expect(await offered()).toContain('redate');
  });

  /** Who holds the open clear step of a blocker. */
  const clearHolders = async (blockerId: string): Promise<string[]> => {
    const { rows } = await run(`select owner_user_id as id from work_item where step_id = $1`, [
      (await stepAt(blockerId)).id,
    ]);
    return (rows as { id: string }[]).map((row) => row.id);
  };

  it('gives the clear step to whoever may acknowledge, also without the right to close', async () => {
    const people = seatsOn(run, TENANT);
    const planner = await people.colleague(PROJECT, holder, 'planner');
    const foreman = await people.colleague(PROJECT, holder, 'foreman');

    const id = await raised(await signedIn(raiser));

    const holders = await clearHolders(id);
    expect(holders).toContain(planner.userId);
    expect(holders).not.toContain(foreman.userId);
  });

  it('gives the clear step to nobody of a suspended company', async () => {
    const status = (to: string) =>
      run(`update participants set status = $2 where id = $1`, [holder.participantId, to]);
    await status('suspended');
    try {
      const id = await raised(await signedIn(raiser));

      expect(await clearHolders(id)).toEqual([]);
    } finally {
      await status('active');
    }
  });

  it('refuses a decision on a step of a blocker that is no longer open', async () => {
    const id = await raised(await signedIn(raiser));
    const clear = await stepAt(id);
    // Written past the routes, as a lost race would leave it: the step is still open.
    await run(`update blockers set status = 'cancelled' where id = $1`, [id]);

    const decided = await decideStep(holder, clear, { outcome: 'approved' });

    expect(decided.statusCode, decided.body).toBe(409);
    expect(await shown(id)).toEqual(['1.clear:open', '1.confirm:pending']);
  });

  it('does not show the step to a company with no part in the blocker', async () => {
    const id = await raised(await signedIn(raiser));
    const clear = await stepAt(id);
    const outsider = await seatsOn(run, TENANT).seat(PROJECT);
    await run(`update participants set party_type = 'enabling_contractor' where id = $1`, [
      outsider.participantId,
    ]);

    const refused = await decideStep(outsider, clear, { outcome: 'approved' });

    expect(refused.statusCode, refused.body).toBe(404);
  });
});
