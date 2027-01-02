/**
 * Milestones and delay alerts (M04-5a) behind real sessions: the principal of every request is
 * built by `SessionPrincipalSource`, once for every company around a project.
 */
import { randomUUID } from 'node:crypto';
import {
  milestoneListSchema,
  milestoneSchema,
  type Milestone,
  progressAlertListSchema,
  alertsWidgetSchema,
  handoverWidgetSchema,
  progressOverviewSchema,
  widgetDataSchema,
} from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { describeProgressAlerts } from '../src/modules/progress/alerts/alert.describe-record.js';
import { progressAlertNotifications } from '../src/modules/progress/alerts/alert.notifications.js';
import { alertReaders } from '../src/modules/progress/alerts/alert-readers.js';
import { addDays, dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import type { ConsumedEvent } from '../src/platform/events/consumers/handler.js';
import { recordingLogger } from './events/support.js';
import {
  type CastKey,
  NODES,
  OTHER_PROJECT,
  PROJECT,
  type PlanWorld,
  startPlanWorld,
  TENANT,
} from './support/plan-world.js';
import { Browser } from './support/auth-session-harness.js';
import { seatsOn } from './support/seats.js';

let world: PlanWorld;
let outsider: Browser;
const today = dubaiDateOf(new Date());

beforeAll(async () => {
  world = await startPlanWorld();
  const person = await seatsOn((text, values) => world.run(text, values), TENANT).seat(
    OTHER_PROJECT,
  );
  outsider = new Browser(world.app);
  await outsider.signIn(person.subject);
}, 180_000);

afterAll(async () => {
  await world.stop();
});

const body = (code: string, extra: object = {}) => ({
  code,
  kind: 'contractual',
  nameEn: `Milestone ${code}`,
  plannedDate: addDays(today, 30),
  ...extra,
});

const create = (who: CastKey, milestone: object, key?: string) =>
  world.call(who, 'POST', 'milestones', { body: milestone, ...(key ? { key } : {}) });

async function created(code: string, extra: object = {}): Promise<Milestone> {
  const response = await create('planner', body(code, extra));
  expect(response.statusCode, response.body).toBe(201);
  return milestoneSchema.parse(response.json());
}

const list = async (who: CastKey = 'planner') => {
  const response = await world.call(who, 'GET', 'milestones');
  expect(response.statusCode, response.body).toBe(200);
  return milestoneListSchema.parse(response.json());
};

const codeOf = (response: { json: () => unknown }) => (response.json() as { code: string }).code;

const alerts = async (who: CastKey) => {
  const response = await world.call(who, 'GET', 'progress/alerts');
  expect(response.statusCode, response.body).toBe(200);
  return progressAlertListSchema.parse(response.json()).data;
};

describe('the milestones of a project', () => {
  it('counts the days down to the handover milestone', async () => {
    expect((await list()).handover).toBeNull();

    const handover = await created('HO', { kind: 'handover', plannedDate: addDays(today, 14) });
    const answer = await list();

    expect(answer.today).toBe(today);
    expect(answer.handover).toMatchObject({
      milestoneId: handover.id,
      calendarDays: 14,
      workingDays: 10,
      certifiedDate: null,
    });
  });

  it('answers a replayed create with the first answer and adds nothing', async () => {
    const key = randomUUID();
    const first = await create('planner', body('R1'), key);
    const second = await create('planner', body('R1'), key);

    expect(second.statusCode, second.body).toBe(201);
    expect(second.json()).toEqual(first.json());
    expect((await list()).data.filter((item) => item.code === 'R1')).toHaveLength(1);
  });

  it.each([
    ['a second milestone with the same code', body('HO')],
    ['a second handover milestone', body('HO2', { kind: 'handover' })],
  ])('refuses %s', async (_, milestone) => {
    const response = await create('planner', milestone);

    expect(response.statusCode, response.body).toBe(422);
    expect(codeOf(response)).toBe('MILESTONE_DUPLICATE');
  });

  it.each([
    ['code', { code: 'AED5000' }],
    ['English name', { nameEn: 'Slab poured, AED 25,000 due' }],
    ['Arabic name', { nameAr: 'دفعة 25000 درهم' }],
  ])('refuses an amount of money in the %s, at creation and at a change', async (_, typed) => {
    const plain = await created(`M${randomUUID().slice(0, 8)}`);

    const added = await create('planner', body('MONEY', typed));
    expect(added.statusCode, added.body).toBe(422);
    expect(codeOf(added)).toBe('MONEY_IN_TEXT');

    // A code is set once; only the names can be changed.
    if ('code' in typed) return;
    const changed = await world.call('planner', 'PATCH', `milestones/${plain.id}`, {
      body: typed,
      ifMatch: 1,
    });
    expect(changed.statusCode, changed.body).toBe(422);
    expect(codeOf(changed)).toBe('MONEY_IN_TEXT');
  });

  it('refuses an activity that is not a leaf of the project', async () => {
    const response = await create('planner', body('BAD', { activityIds: [NODES.a] }));

    expect(response.statusCode, response.body).toBe(422);
    expect(codeOf(response)).toBe('REFERENCE_INVALID');
  });

  it('changes a milestone only with the version that was read', async () => {
    const milestone = await created('P1', { activityIds: [NODES.a1] });
    const path = `milestones/${milestone.id}`;
    const change = { nameEn: 'Podium slab' };

    const blind = await world.call('planner', 'PATCH', path, { body: change });
    const done = await world.call('planner', 'PATCH', path, { body: change, ifMatch: 1 });
    const stale = await world.call('planner', 'PATCH', path, { body: change, ifMatch: 1 });

    expect(blind.statusCode, blind.body).toBe(428);
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json()).toMatchObject({ nameEn: 'Podium slab', activityIds: [NODES.a1] });
    expect(done.headers.etag).toBe('"2"');
    expect(stale.statusCode, stale.body).toBe(409);
  });

  it('is certified once, never for a day to come, and then stays as it is', async () => {
    const milestone = await created('C1');
    const path = `milestones/${milestone.id}`;
    const certify = (certifiedDate: string) =>
      world.call('resident', 'POST', `${path}/certify`, { body: { certifiedDate }, ifMatch: 1 });

    const early = await certify(addDays(today, 1));
    const done = await certify(today);
    const after = await world.call('planner', 'PATCH', path, {
      body: { nameEn: 'Other' },
      ifMatch: 2,
    });

    expect(early.statusCode, early.body).toBe(400);
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json()).toMatchObject({ status: 'certified', certifiedDate: today });
    expect(after.statusCode, after.body).toBe(422);
    expect(codeOf(after)).toBe('RECORD_STATE_INVALID');
  });
});

describe('a missed milestone', () => {
  let missed: Milestone;

  beforeAll(async () => {
    missed = await created('LATE', { plannedDate: addDays(today, -10) });
  });

  it('is shown overdue and raises an alert at once, with its event', async () => {
    const shown = (await list()).data.find((item) => item.id === missed.id);
    const raised = (await alerts('planner')).filter((alert) => alert.subjectId === missed.id);
    const events = await world.run<{ event_type: string }>(
      `select event_type from outbox_event where payload ->> 'subject_id' = $1`,
      [missed.id],
    );

    expect(shown?.status).toBe('overdue');
    expect(raised).toMatchObject([
      {
        ruleKey: 'milestone.missed',
        severity: 'missed',
        subjectType: 'milestone',
        subjectCode: 'LATE',
        facts: { plannedDate: addDays(today, -10) },
      },
    ]);
    expect(events.map((event) => event.event_type)).toEqual(['progress_alert.raised.v1']);
  });

  it('is shown to the client as well as to the main contractor', async () => {
    await expect(alerts('developer')).resolves.toEqual(await alerts('planner'));
  });

  const notification = async (flags: { watch?: boolean; late?: boolean } = {}) => {
    const [raised] = await world.run<{ payload: object }>(
      `select payload from outbox_event
        where event_type = 'progress_alert_run.recorded.v1' order by seq desc limit 1`,
    );
    if (raised === undefined) throw new Error('The run told no event.');
    const event = {
      envelope: { tenantId: TENANT, projectId: PROJECT, actor: { type: 'system' } },
      payload: { ...raised.payload, ...flags },
    } as unknown as ConsumedEvent;
    const [watch, late] = progressAlertNotifications(world.database, recordingLogger());
    if (watch === undefined || late === undefined) throw new Error('Two types are declared.');
    const told = (type: typeof watch) =>
      world.database.withScope({ tenantId: TENANT, projectId: PROJECT }, (tx) =>
        type.recipients({ tx, event }),
      );
    return { watch: await told(watch), late: await told(late) };
  };

  it('tells the people who may read it, by the severity of the alert', async () => {
    const { watch, late } = await notification();

    // The planner holds no role that is told of a milestone, and this resident engineer has no
    // discipline on their seat, so sees no activity and hence not the whole project.
    expect(late.map((person) => person.userId)).toEqual([world.members.developer.userId]);
    expect(watch).toEqual([]);
  });

  it('tells a person once of a run that holds both kinds, by the more urgent one', async () => {
    const developer = [world.members.developer.userId];
    const userIds = async () => {
      const { watch, late } = await notification({ watch: true, late: true });
      return {
        watch: watch.map((person) => person.userId),
        late: late.map((person) => person.userId),
      };
    };
    // A second alert of the same run, which only asks to watch.
    const [added] = await world.run<{ id: string }>(
      `insert into progress_alert
       select (jsonb_populate_record(a, jsonb_build_object(
                'id', gen_random_uuid(), 'rule_key', 'milestone.at_risk', 'severity', 'watch'))).*
         from progress_alert a where a.subject_id = $1
       returning id`,
      [missed.id],
    );
    try {
      await expect(userIds()).resolves.toEqual({ watch: [], late: developer });
      await world.run(
        `update progress_alert set severity = 'watch' where subject_id = $1 and id <> $2`,
        [missed.id, added?.id],
      );
      await expect(userIds()).resolves.toEqual({ watch: developer, late: [] });
    } finally {
      await world.run('delete from progress_alert where id = $1', [added?.id]);
      await world.run(`update progress_alert set severity = 'missed' where subject_id = $1`, [
        missed.id,
      ]);
    }
  });

  it('leaves out only the person told of the more urgent kind, and names the activity in Arabic', async () => {
    // A watch alert of an activity, which the planner is told of and the developer is not.
    const [added] = await world.run<{ id: string }>(
      `insert into progress_alert
       select (jsonb_populate_record(a, jsonb_build_object(
                'id', gen_random_uuid(), 'rule_key', 'activity.start_late', 'severity', 'watch',
                'subject_type', 'leaf', 'subject_id', $2::uuid, 'responsible_org_id', null))).*
         from progress_alert a where a.subject_id = $1
       returning id`,
      [missed.id, NODES.a1],
    );
    await world.run(`update wbs_nodes set name_ar = 'أعمال الخرسانة' where id = $1`, [NODES.a1]);
    try {
      const { watch, late } = await notification({ watch: true, late: true });
      const found = (await alerts('planner')).find((alert) => alert.subjectId === NODES.a1);

      expect(watch.map((person) => person.userId)).toEqual([world.members.planner.userId]);
      expect(late.map((person) => person.userId)).toEqual([world.members.developer.userId]);
      expect(found?.subjectNameAr).toBe('أعمال الخرسانة');
    } finally {
      await world.run('delete from progress_alert where id = $1', [added?.id]);
    }
  });

  it('shows nothing to a person whose company takes no part in the project', async () => {
    const readerOf = await alertReaders(world.database)(TENANT, PROJECT);
    const principal = {
      userId: world.members.developer.userId,
      tenantId: TENANT,
      orgId: randomUUID(),
      partyType: 'developer',
      partyTypeId: 'developer',
      assignments: [
        { roleId: 'developer_representative', scope: { level: 'project', projectId: PROJECT } },
      ],
    } as const;

    const maySee = await readerOf(principal);

    expect(maySee({ subjectType: 'milestone', subjectId: missed.id })).toBe(false);
  });

  it('names a milestone in both languages, where it has an Arabic name', async () => {
    await world.run(`update milestone set name_ar = 'صب البلاطة' where id = $1`, [missed.id]);

    const found = (await alerts('developer')).find((alert) => alert.subjectId === missed.id);

    expect(found).toMatchObject({
      subjectName: 'Milestone LATE',
      subjectNameAr: 'صب البلاطة',
    });
  });

  it('shows the notified record only to whoever may read the alert now', async () => {
    const count = (await alerts('developer')).length;
    const describeRecords = describeProgressAlerts(world.database, recordingLogger());
    const seenBy = async (who: CastKey) => {
      const { userId, organisationId } = world.members[who];
      const viewer = { tenantId: TENANT, userId, organisationId, locale: 'en' as const };
      const shown = await describeRecords(viewer, [
        { type: 'progress_alert', id: PROJECT, projectId: PROJECT },
      ]);
      return [...shown.values()];
    };

    await expect(seenBy('developer')).resolves.toMatchObject([
      { title: `Open delay alerts: ${String(count)}`, status: 'missed', projectName: 'Tower' },
    ]);
    await expect(seenBy('otherPlanner')).resolves.toEqual([]);
    await expect(seenBy('resident')).resolves.toEqual([]);
  });

  it('writes the change into the audit log', async () => {
    const rows = await world.run<{ action: string }>(
      `select action from audit_event where record_type = 'milestone' and record_id = $1`,
      [missed.id],
    );

    expect(rows.map((row) => row.action)).toEqual(['progress.milestone_create']);
  });
});

describe('who may do what with milestones and alerts', () => {
  // Every company around the project. `403`: they may read and not write; `404`: not theirs to read.
  it.each([
    ['developer', { read: 200, alerts: 200, create: 403 }],
    ['planner', { read: 200, alerts: 200, create: 201 }],
    ['resident', { read: 200, alerts: 404, create: 403 }],
    ['otherPlanner', { read: 404, alerts: 404, create: 404 }],
    // Their role holds no milestone permission, so the milestones are not theirs to know.
    ['consultantLead', { read: 404, alerts: 404, create: 404 }],
    ['secondConsultant', { read: 404, alerts: 404, create: 404 }],
  ] as const)('answers the %s', async (who, expected) => {
    const read = await world.call(who, 'GET', 'milestones');
    const alertList = await world.call(who, 'GET', 'progress/alerts');
    const write = await create(who, body(`W-${who}`));

    expect({
      read: read.statusCode,
      alerts: alertList.statusCode,
      create: write.statusCode,
    }).toEqual(expected);
  });

  it('lets only the consultant certify', async () => {
    const milestone = await created('C2');
    const certify = (who: CastKey) =>
      world.call(who, 'POST', `milestones/${milestone.id}/certify`, {
        body: { certifiedDate: today },
        ifMatch: 1,
      });

    expect((await certify('planner')).statusCode).toBe(403);
    expect((await certify('developer')).statusCode).toBe(403);
    expect((await certify('resident')).statusCode).toBe(200);
  });

  it('does not tell a person of another project that the project exists', async () => {
    const response = await outsider.request('GET', `/api/v1/projects/${PROJECT}/milestones`);

    expect(response.statusCode, response.body).toBe(404);
  });

  it.each(['milestones', 'progress/alerts'])('wants a session for %s', async (path) => {
    const response = await world.app.app.inject({
      method: 'GET',
      url: `/api/v1/projects/${PROJECT}/${path}`,
      headers: { 'x-request-id': randomUUID() },
    });

    expect(response.statusCode, response.body).toBe(401);
  });
});

/** W36 and W37 open on a permission held anywhere, so each source must ask what its route asks. */
describe('the oversight widgets', () => {
  const parties = [
    'developer',
    'planner',
    'otherPlanner',
    'consultantLead',
    'resident',
    'secondConsultant',
  ] as const;

  const widget = async (who: CastKey, id: 'W36' | 'W37') => {
    const response = await world.call(who, 'GET', `widgets/${id}/data`);
    const answer =
      response.statusCode === 200 ? widgetDataSchema.parse(response.json()) : undefined;
    return {
      statusCode: response.statusCode,
      data: answer?.status === 'ready' ? answer.data : undefined,
    };
  };

  it.each(parties)('give the %s exactly the alerts of the alerts route', async (who) => {
    const route = await world.call(who, 'GET', 'progress/alerts');
    const { statusCode, data } = await widget(who, 'W37');

    if (route.statusCode !== 200) {
      expect([403, 404]).toContain(statusCode);
      return;
    }
    expect(statusCode).toBe(200);
    const listed = progressAlertListSchema.parse(route.json()).data;
    const shown = alertsWidgetSchema.parse(data);
    expect(shown.items.map((item) => item.id)).toEqual(listed.slice(0, 10).map((item) => item.id));
    expect(shown.hasMore).toBe(listed.length > 10);
  });

  it.each(parties)(
    'give the %s the countdown only with the milestones, and figures only with the overview',
    async (who) => {
      const overview = await world.call(who, 'GET', 'progress/overview');
      const milestones = await world.call(who, 'GET', 'milestones');
      const { statusCode, data } = await widget(who, 'W36');

      if (overview.statusCode !== 200) {
        expect([403, 404]).toContain(statusCode);
        return;
      }
      expect(statusCode).toBe(200);
      const shown = handoverWidgetSchema.parse(data);
      const figures = progressOverviewSchema.parse(overview.json());
      expect(shown).toMatchObject({ band: figures.band, adherenceBp: figures.adherenceBp });
      expect(shown.handoverHidden).toBe(milestones.statusCode !== 200);
      expect(shown.handover === null).toBe(milestones.statusCode !== 200);
    },
  );

  // No role sees a whole project's progress and not its milestones. A project whose contractors
  // have left does: the milestones belong to a main contractor, and there is none.
  it('say nothing of the date while the project has no main contractor', async () => {
    const contractors = [world.members.planner, world.members.otherPlanner].map(
      (member) => member.participantId,
    );
    const stand = (status: string) =>
      world.run('update participants set status = $2 where id = any($1)', [contractors, status]);
    await stand('removed');
    try {
      const milestones = await world.call('developer', 'GET', 'milestones');
      const { statusCode, data } = await widget('developer', 'W36');

      expect(milestones.statusCode, milestones.body).not.toBe(200);
      expect(statusCode).toBe(200);
      expect(handoverWidgetSchema.parse(data)).toMatchObject({
        handover: null,
        handoverHidden: true,
      });
    } finally {
      await stand('active');
    }
  });

  it('count the days to handover for the client', async () => {
    const { data } = await widget('developer', 'W36');

    expect(handoverWidgetSchema.parse(data).handover).toMatchObject({
      calendarDays: 14,
      workingDays: 10,
      certifiedDate: null,
    });
  });
});
