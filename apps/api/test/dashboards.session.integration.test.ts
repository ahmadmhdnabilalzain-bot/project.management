/**
 * The dashboard's widgets through real sessions: each answers with the rights of the person who
 * asks, and one with no source yet says so. Client, consultant, contractor and a second
 * contractor that must learn nothing.
 */
import { randomUUID } from 'node:crypto';
import {
  type BallInCourtWidget,
  DASHBOARD_TEMPLATES,
  type DefaultDashboard,
  type ModuleSwitches,
  type RfiDetail,
  type WidgetData,
  type WorkListWidget,
} from '@pm/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MyWork } from '../src/modules/platform/notifications/my-work/my-work.service.js';
import type { WorkSource } from '../src/modules/platform/notifications/ports.js';
import { IDS } from './grants/grants-fixture.js';
import {
  application,
  BASE,
  browsers,
  call,
  decide,
  deliver,
  join,
  run,
  sent,
  startWorld,
  stopWorld,
  type Person,
  userOf,
} from './support/submittal-world.js';

beforeAll(async () => {
  await startWorld();
  await join('manager');
  await join('rivalManager');
  await join('designManager');
  await join('director');
});
afterAll(stopWorld);

beforeEach(async () => {
  // Every test starts with nothing waiting: neither a step nor a record sent back.
  await run(`update work_item set status = 'cancelled', closed_at = now() where status = 'open'`);
  // Submittals keep their steps in the restricted tables; every class is cleared.
  for (const table of ['workflow_step', 'grt_workflow_step', 'con_workflow_step']) {
    await run(`update ${table} set status = 'cancelled' where status = 'open'`);
  }
  await run(
    `update submittal_revisions set state = 'approved' where state in ('returned', 'rejected')`,
  );
  // A request's state is guarded by company; the clean-up between tests is no company.
  await run(`alter table rfis disable trigger user`);
  await run(
    `update rfis set state = 'voided', void_reason = 'Between tests'
      where state not in ('draft', 'voided')`,
  );
  await run(`alter table rfis enable trigger user`);
});

/** The client, the consultant and both contractors, in the roles that hold "ball in court". */
const WITH_BALL = ['developer', 'resident', 'manager', 'rivalManager'] as const;

const dashboard = async (who: Person): Promise<DefaultDashboard> => {
  const response = await call(who, 'GET', `${BASE}/dashboards/default`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<DefaultDashboard>();
};

const widget = (who: Person, id: string, query = '') =>
  call(who, 'GET', `${BASE}/widgets/${id}/data${query}`);

async function workList(who: Person, id: 'W01' | 'W02', query = ''): Promise<WorkListWidget> {
  const response = await widget(who, id, query);
  expect(response.statusCode, `${who}: ${response.body}`).toBe(200);
  const answer = response.json<WidgetData>();
  if (answer.status !== 'ready') throw new Error(`${id} is ${answer.status}`);
  return answer.data as unknown as WorkListWidget;
}

const records = async (who: Person, id: 'W01' | 'W02') =>
  (await workList(who, id)).items.map((item) => item.recordId);

describe('which widgets a person is offered', () => {
  it.each(WITH_BALL)('offers %s the built widgets and marks the rest as not built', async (who) => {
    const { widgets } = await dashboard(who);
    const status = new Map(widgets.map((entry) => [entry.id, entry.status]));

    expect(status.get('W01')).toBe('ready');
    expect(status.get('W02')).toBe('ready');
    expect(status.get('W22')).toBe('not_built');
    // Later releases are not offered at all.
    expect(status.has('W13')).toBe(false);
    expect(status.has('W29')).toBe(false);
  });

  it.each(['engineer', 'checker', 'rival'] as const)(
    'leaves out for %s a widget whose permission the role does not hold',
    async (who) => {
      const ids = (await dashboard(who)).widgets.map((entry) => entry.id);

      expect(ids).toContain('W01');
      expect(ids).not.toContain('W02');
      expect((await widget(who, 'W02')).statusCode).toBe(404);
    },
  );
});

describe('the money widgets', () => {
  // The audience of a commercial widget is by party type, not by the company's class (L-039).
  const offersVariations = async (who: Person) =>
    (await dashboard(who)).widgets.some((entry) => entry.id === 'W15');

  it('are offered to the client and the main contractor', async () => {
    expect(await offersVariations('developer')).toBe(true);
    expect(await offersVariations('manager')).toBe(true);
  });

  it('are not offered to the consultant or to another contractor', async () => {
    expect(await offersVariations('resident')).toBe(false);
    expect(await offersVariations('rivalManager')).toBe(false);
    expect((await widget('resident', 'W15')).statusCode).toBe(404);
  });
});

describe('the order and the choice of widgets', () => {
  it.each([
    ['developer', 'developer'],
    ['resident', 'lead_consultant'],
    ['manager', 'main_contractor'],
    ['rivalManager', 'enabling_contractor'],
  ] as const)('are for %s those of the %s template, in its order', async (who, partyType) => {
    const shown = (await dashboard(who)).widgets.map((entry) => entry.id);
    const template = DASHBOARD_TEMPLATES[partyType] ?? [];

    expect(shown.length).toBeGreaterThan(2);
    expect(shown).toEqual(template.filter((id) => shown.includes(id)));
  });
});

describe('a widget with no source', () => {
  it('says so and carries no number', async () => {
    const response = await widget('resident', 'W22');

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toEqual({ widgetId: 'W22', widgetVersion: 1, status: 'not_built' });
  });
});

describe('what is not there for the caller', () => {
  it.each(['W99', 'W13', 'W1', 'abc'])('answers 404 for the widget %s', async (id) => {
    expect((await widget('developer', id)).statusCode).toBe(404);
  });

  it('answers 404 for a project the caller has no seat on', async () => {
    const other = `/api/v1/projects/${randomUUID()}`;

    for (const url of [`${other}/dashboards/default`, `${other}/widgets/W01/data`]) {
      expect((await call('developer', 'GET', url)).statusCode, url).toBe(404);
    }
  });

  it('answers 401 without a session', async () => {
    const browser = browsers.get('developer');
    if (browser === undefined) throw new Error('developer is not signed in');
    const held = new Map(browser.jar);
    browser.jar.clear();
    try {
      const response = await browser.request('GET', `${BASE}/dashboards/default`);
      expect(response.statusCode).toBe(401);
    } finally {
      for (const [name, value] of held) browser.jar.set(name, value);
    }
  });

  it('refuses a filter the widget cannot apply, instead of ignoring it', async () => {
    const response = await widget('developer', 'W01', '?dateFrom=2026-01-01&dateTo=2026-02-01');

    expect(response.statusCode, response.body).toBe(400);
    expect(response.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

/** Whether the record's own screen opens for this person: what every widget must agree with. */
const opens = async (who: Person, path: 'submittals' | 'rfis', id: string) =>
  (await call(who, 'GET', `${BASE}/${path}/${id}`)).statusCode === 200;

async function court(who: Person, query = ''): Promise<BallInCourtWidget> {
  return (await workList(who, 'W02', query)) as unknown as BallInCourtWidget;
}

const holdersOf = async (who: Person, id: string) =>
  (await court(who)).items.find((item) => item.recordId === id)?.holders;

async function companyName(id: string): Promise<string | undefined> {
  const { rows } = await run<{ legal_name_en: string }>(
    'select legal_name_en from organisations where id = $1',
    [id],
  );
  return rows[0]?.legal_name_en;
}

/** A submittal the consultant sent back: work of the contractor, and no open step. */
async function returned(): Promise<string> {
  const id = await sent();
  await decide('checker', id, { outcome: 'approved' });
  await decide('resident', id, { outcome: 'revise_and_resubmit', comment: 'Resubmit the data.' });
  await deliver();
  return id;
}

/** A request for information the contractor put to the consultant. */
async function asked(): Promise<string> {
  const draft = await call('engineer', 'POST', `${BASE}/rfis`, {
    body: {
      subject: 'Ceiling height, corridor L7',
      question: 'Which height governs?',
      lang: 'en',
      disciplineCode: 'ARC',
      addressedOrganisationId: IDS.consultant,
    },
  });
  expect(draft.statusCode, draft.body).toBe(201);
  const { id, rowVersion } = draft.json<RfiDetail>();
  const issued = await call('engineer', 'POST', `${BASE}/rfis/${id}/issue`, {
    version: rowVersion,
  });
  expect(issued.statusCode, issued.body).toBe(200);
  await deliver();
  return id;
}

/**
 * Open steps and work items on records that nobody may open, all due before the real one: copies
 * of it that point at no record. The steps go where the whole project reads them, so that nothing
 * but the record's describer hides them.
 */
async function bury(recordId: string, holder: Person, count: number): Promise<void> {
  const inserted = await run(
    `with copies as (
       select gen_random_uuid() as instance_id, gen_random_uuid() as step_id,
              gen_random_uuid() as record_id
         from generate_series(1, $2::int)
     ), instances as (
       insert into workflow_instance
       select (jsonb_populate_record(null::workflow_instance, to_jsonb(w) || jsonb_build_object(
                 'id', c.instance_id, 'record_id', c.record_id))).*
         from grt_workflow_instance w, copies c where w.record_id = $1
     ), steps as (
       insert into workflow_step
       select (jsonb_populate_record(null::workflow_step, to_jsonb(s) || jsonb_build_object(
                 'id', c.step_id, 'instance_id', c.instance_id,
                 'due_at', '2000-01-01T00:00:00Z'))).*
         from grt_workflow_step s join grt_workflow_instance w on w.id = s.instance_id, copies c
        where w.record_id = $1 and s.status = 'open'
     )
     insert into work_item
     select (jsonb_populate_record(i, jsonb_build_object(
               'id', gen_random_uuid(), 'step_id', c.step_id, 'record_id', c.record_id,
               'due_at', '2000-01-01T00:00:00Z'))).*
       from work_item i, copies c
      where i.record_id = $1 and i.status = 'open' and i.owner_user_id = $3`,
    [recordId, count, userOf(holder)],
  );
  // A copy of nothing would make the test pass without proving anything.
  expect(inserted.rowCount).toBe(count);
}

describe('My Work', () => {
  it('shows a step to the person who holds it, and to nobody else', async () => {
    const id = await sent();

    expect(await records('checker', 'W01')).toEqual([id]);
    expect(await records('developer', 'W01')).toEqual([]);
    expect(await records('rival', 'W01')).toEqual([]);
  });

  it('describes the record in the language asked for', async () => {
    const id = await sent();

    const { items, hasMore } = await workList('checker', 'W01', '?language=ar');

    expect(hasMore).toBe(false);
    expect(items[0]).toMatchObject({
      recordId: id,
      recordType: 'submittal',
      kind: 'contractorCheck',
      typeLabel: 'تقديم',
      overdue: false,
      dueAt: null,
    });
  });

  it('holds a submittal sent back, and a request for information to answer', async () => {
    const back = await returned();
    const rfi = await asked();

    expect(await records('manager', 'W01')).toContain(back);
    expect(await records('resident', 'W01')).toEqual([rfi]);
  });

  it('is not emptied by more than a hundred rows the person may not open', async () => {
    const id = await sent();
    await bury(id, 'checker', 120);

    const { items, hasMore } = await workList('checker', 'W01');

    expect(items.map((item) => item.recordId)).toEqual([id]);
    expect(hasMore).toBe(false);
  });
});

describe('ball in court', () => {
  const peopleOf = async (who: Person, id: string) =>
    (await court(who)).items.find((item) => item.recordId === id)?.people;

  const personName = async (who: Person) =>
    (
      await run<{ display_name: string }>('select display_name from users where id = $1', [
        userOf(who),
      ])
    ).rows[0]?.display_name;

  it('names the person to their own company, and to every other company only the company', async () => {
    const id = await sent();

    // The step is assigned to both of the contractor's own checkers.
    expect(await peopleOf('manager', id)).toEqual(
      [await personName('checker'), await personName('manager')].sort(),
    );

    await decide('checker', id, { outcome: 'approved' });
    await deliver();
    expect(await peopleOf('resident', id)).toContain(await personName('resident'));
    // The client and the contractor see who holds it now, and no person's name.
    for (const who of ['developer', 'manager'] as const) {
      expect(await peopleOf(who, id), who).toEqual([]);
    }
  });

  it('shows a request that waits to be sent again as held by the company that asked', async () => {
    const id = await asked();
    await run(
      `delete from record_party_grant
        where record_type = 'rfi' and record_id = $1 and grant_role = 'addressee'`,
      [id],
    );

    const item = (await court('manager')).items.find((entry) => entry.recordId === id);
    expect(item?.kind).toBe('rfiResend');
    expect(item?.holders).toEqual([await companyName(IDS.contractor)]);
  });

  it('names the holder in the language asked for', async () => {
    const id = await sent();
    await run(`update organisations set legal_name_ar = 'شركة المقاول' where id = $1`, [
      IDS.contractor,
    ]);

    const named = (await court('manager', '?language=ar')).items.find(
      (item) => item.recordId === id,
    );
    expect(named?.holders).toEqual(['شركة المقاول']);
    expect(await holdersOf('manager', id)).toEqual([await companyName(IDS.contractor)]);
  });

  it('lists a record once when it is both a step and something a module holds', async () => {
    const id = await returned();
    // One step left open on a submittal that was sent back, so that both reads find it.
    const reopened = await run(
      `update grt_workflow_step set status = 'open', outcome = null
        where id = (select s.id from grt_workflow_step s
                      join grt_workflow_instance i on i.id = s.instance_id
                     where i.record_id = $1 order by s.stage_index desc limit 1)`,
      [id],
    );
    expect(reopened.rowCount).toBe(1);

    expect((await records('manager', 'W02')).filter((record) => record === id)).toEqual([id]);
  });

  it('can never list a deleted submittal: a sent one has a number and cannot be deleted', async () => {
    const id = await returned();

    await expect(
      run('update submittals set deleted_at = now() where id = $1', [id]),
    ).rejects.toThrow('submittals_numbered_not_deleted');
  });

  it.each(['submittal', 'rfi'])('reads no %s while its module is switched off', async (type) => {
    const ids = { submittal: await sent(), rfi: await asked() };
    // The switches are frozen, so the reader of work is given others for these reads.
    const deps = Reflect.get(application().get(MyWork), 'deps') as {
      switches: ModuleSwitches;
      workSources: readonly WorkSource[];
    };
    const { switches, workSources } = deps;
    const readTypes: string[] = [];
    deps.switches = { ...switches, isRecordTypeEnabled: (recordType) => recordType !== type };
    deps.workSources = workSources.map((source) => ({
      recordType: source.recordType,
      waiting: (...args) => (readTypes.push(source.recordType), source.waiting(...args)),
      held: (...args) => (readTypes.push(source.recordType), source.held(...args)),
    }));
    try {
      const listed = await records('manager', 'W02');
      expect(listed).not.toContain(ids[type as keyof typeof ids]);
      expect(listed).toHaveLength(1);
      await records('manager', 'W01');
      // The other module's records are still read; this one's are not even asked for.
      expect(readTypes).not.toHaveLength(0);
      expect(readTypes).not.toContain(type);
    } finally {
      deps.switches = switches;
      deps.workSources = workSources;
    }
  });

  it('lists an open step for everyone who may open the record, with the company that holds it', async () => {
    const id = await sent();

    for (const who of [...WITH_BALL, 'director', 'designManager'] as const) {
      const listed = (await records(who, 'W02')).includes(id);
      expect(listed, who).toBe(await opens(who, 'submittals', id));
    }
    expect(await records('rivalManager', 'W02')).toEqual([]);
    expect(await holdersOf('manager', id)).toHaveLength(1);
    const [item] = (await court('manager')).items;
    expect(Date.parse(item?.since ?? '')).not.toBeNaN();
  });

  it('moves to the consultant with the decision, and the contractor sees who holds it', async () => {
    const id = await sent();
    const before = await holdersOf('manager', id);
    await decide('checker', id, { outcome: 'approved' });

    const after = await holdersOf('manager', id);

    expect(after).toHaveLength(1);
    expect(after).not.toEqual(before);
    expect(await holdersOf('resident', id)).toEqual(after);
    // The consultant of another trade may not open it, so it is not there at all.
    expect(await records('designManager', 'W02')).toEqual([id]);
  });

  it('never sends a person of another company', async () => {
    await sent();
    const names = await run<{ display_name: string }>(`select display_name from users`);

    // The one open step is the contractor's; no name may reach the consultant or the client.
    const consultants = await widget('resident', 'W02');
    const clients = await widget('developer', 'W02');

    for (const { display_name: name } of names.rows) {
      expect(consultants.body + clients.body).not.toContain(name);
    }
  });

  it('keeps a submittal that was sent back, held by the company that must resubmit', async () => {
    const id = await returned();

    for (const who of ['manager', 'director', 'developer', 'resident'] as const) {
      const listed = (await records(who, 'W02')).includes(id);
      expect(listed, who).toBe(await opens(who, 'submittals', id));
    }
    expect(await records('director', 'W02')).toEqual([id]);
    expect(await holdersOf('director', id)).toEqual([await companyName(IDS.contractor)]);
    expect(await records('rivalManager', 'W02')).toEqual([]);
  });

  it('drops a submittal that was withdrawn after it came back', async () => {
    const id = await returned();
    const read = await call('manager', 'GET', `${BASE}/submittals/${id}`);
    const withdrawn = await call('manager', 'POST', `${BASE}/submittals/${id}/withdraw`, {
      version: read.json<{ rowVersion: number }>().rowVersion,
      body: { reason: 'The product is no longer used.' },
    });
    expect(withdrawn.statusCode, withdrawn.body).toBe(200);

    expect(await records('manager', 'W02')).not.toContain(id);
    expect(await records('manager', 'W01')).not.toContain(id);
  });

  it('shortens a long title instead of failing', async () => {
    const id = await sent();
    // A sent revision is frozen; the long title stands for what a module may allow.
    await run(`alter table submittal_revisions disable trigger user`);
    await run(`update submittal_revisions set title_en = $2 where submittal_id = $1`, [
      id,
      'x'.repeat(1200),
    ]);
    await run(`alter table submittal_revisions enable trigger user`);

    const [item] = (await court('manager')).items;

    expect(item?.recordId).toBe(id);
    expect(item?.title.length).toBeLessThanOrEqual(1000);
  });

  it('lists a request for information held by the company asked', async () => {
    const id = await asked();

    for (const who of ['manager', 'director', 'developer', 'resident', 'rivalManager'] as const) {
      const listed = (await records(who, 'W02')).includes(id);
      expect(listed, who).toBe(await opens(who, 'rfis', id));
    }
    expect(await records('manager', 'W02')).toEqual([id]);
    // Open: the ball is with the company asked, whoever reads it.
    const consultant = await companyName(IDS.consultant);
    expect(await holdersOf('manager', id)).toEqual([consultant]);
    expect(await holdersOf('resident', id)).toEqual([consultant]);
  });

  it('is not emptied by more than a hundred rows the person may not open', async () => {
    const id = await sent();
    await bury(id, 'checker', 120);

    const { items, hasMore } = await court('manager');

    expect(items.map((item) => item.recordId)).toEqual([id]);
    expect(hasMore).toBe(false);
  });
});
