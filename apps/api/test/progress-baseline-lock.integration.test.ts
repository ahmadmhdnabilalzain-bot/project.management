import type {
  Baseline,
  BaselineItemPage,
  BaselinePage,
  ProgressOverview,
  WeightSet,
} from '@pm/contracts';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeAuthApps } from './support/auth-session-harness.js';
import { planImports } from './support/plan-import.js';
import {
  type CastKey,
  NODES,
  PROJECT,
  type PlanWorld,
  startPlanWorld,
} from './support/plan-world.js';

/** A baseline from draft to locked, through the real routes and sessions (M04-3a part 5). */
let world: PlanWorld;
let imports: ReturnType<typeof planImports>;

beforeAll(async () => {
  world = await startPlanWorld();
  await world.run(`update organisations set legal_name_en = 'Ironbark' where id = $1`, [
    world.members.planner.organisationId,
  ]);
  imports = planImports(world);
}, 120_000);

afterAll(async () => {
  await closeAuthApps();
  await world.stop();
});

const HEADER =
  'wbs_code,parent_wbs_code,name_en,node_type,planned_start,planned_finish,responsible_org';
const programmeFile = (finish = '2026-03-13') =>
  [
    HEADER,
    'A,,Substructure,package,,,',
    `A1,A,Excavation,activity,2026-03-02,${finish},Ironbark`,
    'A2,A,Raft,activity,2026-03-09,2026-03-27,Ironbark',
    'B,,Facade,package,2026-03-16,2026-03-27,Ironbark',
  ].join('\n');

const WEEKLY = 'scopeCode,weekEnding,plannedPct\n,2026-03-06,50\n,2026-03-13,100';

const post = (who: CastKey, id: string, verb: string, body?: object) =>
  world.call(who, 'POST', `baselines/${id}/${verb}`, body === undefined ? {} : { body });

/** The hash of what was sent, as the answering screen reads it. */
const sentHash = async (id: string): Promise<string> => {
  const response = await world.call('planner', 'GET', `baselines/${id}`);
  return response.json<Baseline>().programmeSha256 ?? '0'.repeat(64);
};

/** An answer names what was seen: unless a test gives its own, what is there now. */
const step = async (who: CastKey, id: string, verb: string, body?: object) =>
  post(
    who,
    id,
    verb,
    verb === 'approve' || verb === 'return'
      ? { programmeSha256: await sentHash(id), ...body }
      : body,
  );

async function done(who: CastKey, id: string, verb: string, body?: object): Promise<Baseline> {
  const response = await step(who, id, verb, body);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<Baseline>();
}

const refused = async (who: CastKey, id: string, verb: string, code: string, body?: object) => {
  const response = await step(who, id, verb, body);
  expect(response.json(), response.body).toMatchObject({ status: 422, code });
};

async function draft(finish?: string): Promise<{ id: string; weightSetId: string }> {
  const written = await imports.programme(programmeFile(finish));
  return { id: written.baselineId ?? '', weightSetId: written.weightSetId ?? '' };
}

async function approved(finish?: string) {
  const made = await draft(finish);
  await imports.activate(made.weightSetId);
  await done('planner', made.id, 'submit');
  await done('consultantLead', made.id, 'approve');
  return made;
}

const read = async (who: CastKey, id: string) => world.call(who, 'GET', `baselines/${id}`);

const plannedBp = async (asOf: string) => {
  const response = await world.call('planner', 'GET', `progress/overview?asOf=${asOf}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<ProgressOverview>().plannedBp;
};

describe('from draft to locked', () => {
  let first: { id: string; weightSetId: string };

  it('needs weights in force before it is sent', async () => {
    first = await draft();

    await refused('planner', first.id, 'submit', 'BASELINE_NO_ACTIVE_WEIGHTS');
    await imports.activate(first.weightSetId);
  });

  it('keeps a draft from the consultant and the client', async () => {
    for (const who of ['consultantLead', 'developer', 'resident'] as const) {
      expect((await read(who, first.id)).statusCode, who).toBe(404);
      const list = await world.call(who, 'GET', 'baselines');
      expect(list.json<BaselinePage>().data, who).toEqual([]);
    }
    await refused('planner', first.id, 'lock', 'BASELINE_NOT_APPROVED');
  });

  it('is sent, read by the consultant, and sent back with a reason', async () => {
    const sent = await done('planner', first.id, 'submit');
    expect(sent).toMatchObject({ status: 'submitted', approvalMode: 'approve' });
    expect(sent.programmeSha256).toMatch(/^[0-9a-f]{64}$/);
    await refused('planner', first.id, 'lock', 'BASELINE_NOT_APPROVED');
    await refused('planner', first.id, 'submit', 'BASELINE_ALREADY_SUBMITTED');

    const items = await world.call('consultantLead', 'GET', `baselines/${first.id}/items?limit=2`);
    expect(items.statusCode, items.body).toBe(200);
    const page = items.json<BaselineItemPage>();
    const rest = await world.call(
      'consultantLead',
      'GET',
      `baselines/${first.id}/items?limit=2&cursor=${String(page.page.nextCursor)}`,
    );
    expect(
      [...page.data, ...rest.json<BaselineItemPage>().data].map((item) => item.code).sort(),
    ).toEqual(['A1', 'A2', 'B']);

    const amount = await step('consultantLead', first.id, 'return', {
      comment: 'Penalty of AED 5,000 applies',
    });
    expect(amount.json()).toMatchObject({ status: 422, code: 'MONEY_IN_TEXT' });
    const back = await done('consultantLead', first.id, 'return', { comment: 'Raft too short' });
    expect(back.status).toBe('returned');
    expect(back.decisions.at(-1)).toMatchObject({ comment: 'Raft too short' });
    await refused('planner', first.id, 'lock', 'BASELINE_NOT_APPROVED');
    await refused('consultantLead', first.id, 'approve', 'BASELINE_NOT_SUBMITTED');
  });

  it('cannot change while the consultant has it', async () => {
    await done('planner', first.id, 'submit');

    const weekly = await imports.commit(await imports.checked('weekly', WEEKLY));

    expect(weekly.json()).toMatchObject({ status: 422, code: 'BASELINE_ALREADY_SUBMITTED' });
  });

  it('is answered by the consultant only', async () => {
    for (const who of ['planner', 'otherPlanner', 'resident', 'developer'] as const) {
      const response = await step(who, first.id, 'approve');
      expect([403, 404], who).toContain(response.statusCode);
    }
    expect((await done('consultantLead', first.id, 'approve')).status).toBe('no_objection');
  });

  it('is not locked on other weights than the consultant saw, and can be sent again', async () => {
    const other = await world.call('planner', 'POST', 'progress/weight-sets', {
      body: { basis: 'equal' },
    });
    await imports.activate(other.json<WeightSet>().id);

    await refused('planner', first.id, 'lock', 'BASELINE_CHANGED');
    await done('planner', first.id, 'submit');
    await done('consultantLead', first.id, 'approve');
  });

  it('locks with the calendar of the day, and the plan never moves again', async () => {
    await world.run(
      `insert into tenant_calendar_holiday (tenant_id, holiday_date, label, announced)
       select tenant_id, date '2026-03-04', 'Holiday', true from projects where id = $1`,
      [PROJECT],
    );

    const locked = await done('planner', first.id, 'lock');

    expect(locked).toMatchObject({ status: 'locked', kind: 'original', calendarStored: true });
    const days = await world.run<{ days: number }>(
      `select planned_working_days as days from baseline_programme_item
        where baseline_id = $1 and wbs_node_id = $2`,
      [first.id, NODES.a1],
    );
    expect(days).toEqual([{ days: 9 }]);
    const before = await plannedBp('2026-03-12');
    await world.run(
      `insert into tenant_calendar_holiday (tenant_id, holiday_date, label, announced)
       select tenant_id, date '2026-03-10', 'Late holiday', true from projects where id = $1`,
      [PROJECT],
    );
    expect(await plannedBp('2026-03-12')).toBe(before);
    const events = await world.run(
      `select 1 from outbox_event
        where event_type = 'baseline_programme.locked.v1' and aggregate_id = $1`,
      [first.id],
    );
    expect(events).toHaveLength(1);
  });

  it('refuses every edit afterwards', async () => {
    await refused('planner', first.id, 'lock', 'BASELINE_LOCKED');
    await refused('planner', first.id, 'submit', 'BASELINE_LOCKED');
    await refused('consultantLead', first.id, 'approve', 'BASELINE_LOCKED');
    const weekly = await imports.commit(await imports.checked('weekly', WEEKLY));
    expect(weekly.json()).toMatchObject({ status: 422, code: 'BASELINE_LOCKED' });
  });

  it('records receipt once per company', async () => {
    for (const who of ['consultantLead', 'developer', 'resident'] as const) {
      await done(who, first.id, 'acknowledge');
    }
    await refused('developer', first.id, 'acknowledge', 'BASELINE_ALREADY_ACKNOWLEDGED');
    for (const who of ['planner', 'otherPlanner'] as const) {
      expect([403, 404]).toContain((await step(who, first.id, 'acknowledge')).statusCode);
    }
    const audits = await world.run<{ action: string }>(
      `select action from audit_event where record_id = $1 order by seq`,
      [first.id],
    );
    expect(audits.map((row) => row.action)).toEqual([
      'baseline.submitted',
      'baseline.returned',
      'baseline.submitted',
      'baseline.no_objection',
      'baseline.submitted',
      'baseline.no_objection',
      'baseline.lock',
      'baseline.acknowledged',
      'baseline.acknowledged',
      'baseline.acknowledged',
    ]);
  });

  it('is revised only with a reason', async () => {
    const second = await approved('2026-03-20');

    await refused('planner', second.id, 'lock', 'BASELINE_REASON_REQUIRED');
    const locked = await done('planner', second.id, 'lock', { reason: 'Excavation extended' });
    expect(locked).toMatchObject({ kind: 'revised', reason: 'Excavation extended' });
  });

  it('is replaced by a newer draft', async () => {
    const older = await approved();
    await draft();

    await refused('planner', older.id, 'lock', 'BASELINE_CHANGED', { reason: 'Old' });
    await refused('consultantLead', older.id, 'approve', 'BASELINE_CHANGED');
  });
});

describe('a project that locks first', () => {
  it('needs no no-objection, and tells the reader so', async () => {
    await world.run(
      `insert into progress_baseline_settings (tenant_id, project_id, approval_mode)
       select tenant_id, id, 'acknowledge' from projects where id = $1`,
      [PROJECT],
    );
    try {
      const made = await draft();
      await imports.activate(made.weightSetId);
      await refused('developer', made.id, 'acknowledge', 'BASELINE_NOT_LOCKED').catch(async () => {
        // A draft the client may not see is not found.
        expect((await step('developer', made.id, 'acknowledge')).statusCode).toBe(404);
      });
      const locked = await done('planner', made.id, 'lock', { reason: 'Re-planned' });
      expect(locked).toMatchObject({ status: 'locked', approvalMode: 'acknowledge' });
    } finally {
      await world.run(`delete from progress_baseline_settings`);
    }
  });
});

describe('two writers at once', () => {
  /** Holds the plan lock on a connection of its own while `start` runs, and sees it wait. */
  async function waitsForThePlan(start: () => Promise<{ statusCode: number; body: string }>) {
    const holder = new pg.Client(world.fixture.adminPool.options);
    await holder.connect();
    try {
      await holder.query('begin');
      await holder.query(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [
        `pm.progress.plan:${PROJECT}`,
      ]);
      const running = start();
      let waiting = 0;
      for (let attempt = 0; attempt < 300 && waiting === 0; attempt += 1) {
        const rows = await world.run(
          `select 1 from pg_stat_activity where wait_event_type = 'Lock' and wait_event = 'advisory'`,
        );
        waiting = rows.length;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(waiting, 'the writer did not wait for the plan lock').toBeGreaterThan(0);
      await holder.query('commit');
      return await running;
    } finally {
      await holder.end();
    }
  }

  it('each writer of the plan waits for the others', async () => {
    const made = await draft();
    const set = `progress/weight-sets/${made.weightSetId}`;
    const weekly = await imports.checked('weekly', WEEKLY);

    const commit = await waitsForThePlan(async () => imports.commit(weekly));
    expect(commit.statusCode, commit.body).toBe(200);
    const activation = await waitsForThePlan(async () =>
      world.call('planner', 'POST', `${set}/activate`, { ifMatch: 1 }),
    );
    expect(activation.statusCode, activation.body).toBe(200);
    const submit = await waitsForThePlan(async () => step('planner', made.id, 'submit'));
    expect(submit.statusCode, submit.body).toBe(200);
    const approve = await waitsForThePlan(async () => step('consultantLead', made.id, 'approve'));
    expect(approve.statusCode, approve.body).toBe(200);
    const lock = await waitsForThePlan(async () =>
      step('planner', made.id, 'lock', { reason: 'Weekly curve' }),
    );
    expect(lock.statusCode, lock.body).toBe(200);
  });

  it('locks once when two requests arrive together', async () => {
    const made = await approved();

    const both = await Promise.all([
      step('planner', made.id, 'lock', { reason: 'Twice' }),
      step('planner', made.id, 'lock', { reason: 'Twice' }),
    ]);

    expect(both.map((response) => response.statusCode).sort()).toEqual([200, 422]);
  });
});

describe('what the database holds', () => {
  it('keeps the steps as written, and the maker away from the answer', async () => {
    await expect(world.run(`update baseline_decision set comment = 'x'`)).rejects.toMatchObject({
      constraint: 'progress_append_only',
    });
    await expect(
      world.run(
        `insert into baseline_decision
           (tenant_id, project_id, baseline_id, decision, decided_by, decided_by_org_id,
            programme_sha256)
         select tenant_id, project_id, baseline_id, 'no_objection', decided_by, decided_by_org_id,
                programme_sha256
           from baseline_decision where decision = 'submitted' limit 1`,
      ),
    ).rejects.toMatchObject({ constraint: 'progress_baseline_not_maker' });
  });

  const curvePoint = (baselineId: string, date: string) =>
    world.run(
      `insert into planned_curve_override
         (tenant_id, project_id, baseline_id, wbs_node_id, point_date, planned_ppm)
       select tenant_id, project_id, id, $2, $3::date, 0 from baseline_programme where id = $1`,
      [baselineId, NODES.b, date],
    );

  it.each(['infinity', '-infinity', '1999-12-31', '2100-01-01'])(
    'stores no curve point at %s',
    async (date) => {
      const made = await draft();

      await expect(curvePoint(made.id, date)).rejects.toMatchObject({
        constraint: 'planned_curve_override_date',
      });
    },
  );

  it('reads past an endless point written before the check', async () => {
    const made = await approved();
    const check = `planned_curve_override_date check
      (point_date between date '2000-01-01' and date '2099-12-31') not valid`;
    await world.run(
      `alter table planned_curve_override drop constraint planned_curve_override_date`,
    );
    await curvePoint(made.id, 'infinity');
    await world.run(`alter table planned_curve_override add constraint ${check}`);
    await done('consultantLead', made.id, 'return', { comment: 'x' }).catch(() => undefined);
    await world.run(
      `update baseline_programme set locked_at = now(), locked_by = $2, weekend_days = '{6,7}',
         days_off = '{}' where id = $1`,
      [made.id, world.members.planner.userId],
    );

    await expect(plannedBp('2026-03-12')).resolves.toEqual(expect.any(Number));
  });

  it('says that a baseline locked before calendars were stored has none', async () => {
    const [made] = await world.run<{ id: string }>(
      `insert into baseline_programme (tenant_id, project_id, kind, version_no, weight_set_id)
       select tenant_id, project_id, 'revised', 1000, id from progress_weight_set
        where status = 'active' returning id`,
    );
    const id = made?.id ?? '';
    await curvePoint(id, '2026-03-02');
    await world.run(
      `update baseline_programme set locked_at = now(), locked_by = $2 where id = $1`,
      [id, world.members.planner.userId],
    );

    const response = await read('developer', id);

    expect(response.json()).toMatchObject({ status: 'locked', calendarStored: false });
    await expect(plannedBp('2026-03-12')).resolves.not.toBeUndefined();
  });
});

describe('who may', () => {
  it('gives another contractor nothing', async () => {
    const made = await draft();
    for (const verb of ['submit', 'lock', 'approve', 'acknowledge']) {
      expect([403, 404], verb).toContain((await step('otherPlanner', made.id, verb)).statusCode);
    }
    for (const path of ['baselines', `baselines/${made.id}`, `baselines/${made.id}/items`]) {
      expect([403, 404], path).toContain(
        (await world.call('otherPlanner', 'GET', path)).statusCode,
      );
    }
  });
});

describe('an answer', () => {
  it('takes no answer from a consultant that is not the approving party', async () => {
    const made = await draft();
    await done('planner', made.id, 'submit');

    for (const verb of ['approve', 'return']) {
      const body = verb === 'return' ? { comment: 'Not mine to say' } : {};
      const response = await step('secondConsultant', made.id, verb, body);
      expect(response.statusCode, response.body).toBe(403);
    }
    expect((await read('planner', made.id)).json<Baseline>().status).toBe('submitted');
  });

  it('takes an answer only for what was sent last', async () => {
    const made = await draft();
    await done('planner', made.id, 'submit');
    const seen = await sentHash(made.id);
    const other = await world.call('planner', 'POST', 'progress/weight-sets', {
      body: { basis: 'equal' },
    });
    await imports.activate(other.json<WeightSet>().id);
    await done('planner', made.id, 'submit');

    for (const [verb, body] of [
      ['approve', {}],
      ['return', { comment: 'Old weights' }],
    ] as const) {
      await refused('consultantLead', made.id, verb, 'BASELINE_CHANGED', {
        ...body,
        programmeSha256: seen,
      });
      expect((await post('consultantLead', made.id, verb, body)).statusCode).toBe(400);
    }
    expect((await done('consultantLead', made.id, 'approve')).status).toBe('no_objection');
  });

  it('knows the last step after more than a hundred', async () => {
    const made = await draft();
    await done('planner', made.id, 'submit');
    await world.run(
      `insert into baseline_decision
         (tenant_id, project_id, baseline_id, decision, decided_by, decided_by_org_id,
          programme_sha256, decided_at)
       select tenant_id, project_id, baseline_id, decision, decided_by, decided_by_org_id,
              programme_sha256, decided_at - n * interval '1 millisecond'
         from baseline_decision, generate_series(1, 100) n where baseline_id = $1`,
      [made.id],
    );

    const back = await done('consultantLead', made.id, 'return', { comment: 'Once more' });

    expect(back.status).toBe('returned');
    expect(back.decisions).toHaveLength(100);
    expect(back.decisions.at(-1)).toMatchObject({ comment: 'Once more' });
  });
});
