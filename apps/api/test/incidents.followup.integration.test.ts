/**
 * Investigating, acting and closing (M08-3a), with real sessions: who may take each step, that
 * nobody checks their own work, what another company reads, and what keeps an incident open.
 */
import {
  incidentActionListSchema,
  incidentActionSchema,
  incidentDetailSchema,
  investigationSchema,
  type IncidentAction,
  type IncidentDetail,
  type IncidentNoticeList,
  type Investigation,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  adviser,
  colleague,
  company,
  developer,
  get,
  holder,
  newPlace,
  refused,
  rival,
  run,
  send,
  usePermitWorld,
} from './support/permit-world.js';
import type { Person } from './support/seats.js';

usePermitWorld();

let manager: Person;
let rivalManager: Person;
beforeAll(async () => {
  manager = await colleague(holder, 'hse_manager');
  rivalManager = await colleague(rival, 'hse_manager');
});

const today = (plus = 0) =>
  new Date(Date.now() + (4 * 60 + plus * 24 * 60) * 60_000).toISOString().slice(0, 10);

interface Wanted {
  readonly injuryClass?: string;
  readonly workStopped?: boolean;
}

/** Reported by the officer and classified: a lost time case of the holder’s own worker. */
async function classified({ injuryClass = 'lost_time', workStopped = false }: Wanted = {}) {
  const report = await send(holder, 'POST', '/incidents', {
    reportedKind: 'injury',
    occurredAt: new Date(Date.now() - 60_000).toISOString(),
    locationNodeId: await newPlace(),
    summary: 'A worker fell from a short ladder.',
    sharedSummary: 'A fall on the ground floor.',
    summaryLanguage: 'en',
    workStopped,
    injured: [{ employerOrgId: holder.organisationId }],
  });
  expect(report.statusCode, report.body).toBe(201);
  const incident = incidentDetailSchema.parse(report.json());
  const response = await send(
    holder,
    'PUT',
    `/incidents/${incident.id}/classification`,
    {
      class: injuryClass,
      cases: incident.cases.map((one) => ({ caseId: one.id, injuryClass, lostDays: 0 })),
      emirate: 'dubai',
    },
    incident.rowVersion,
  );
  expect(response.statusCode, response.body).toBe(200);
  return incidentDetailSchema.parse(response.json());
}

const url = (incident: IncidentDetail, path: string) => `/incidents/${incident.id}${path}`;

async function detail(incident: IncidentDetail): Promise<IncidentDetail> {
  return incidentDetailSchema.parse((await get(holder, url(incident, ''))).json());
}

const parsed = (response: { statusCode: number; body: string; json: () => unknown }) => {
  expect(response.statusCode, response.body).toBe(200);
  return investigationSchema.parse(response.json());
};

const start = (person: Person, incident: IncidentDetail) =>
  send(person, 'PUT', url(incident, '/investigation'), {}, incident.rowVersion);

const step = (
  person: Person,
  incident: IncidentDetail,
  path: string,
  body: object,
  current: Investigation,
) =>
  send(
    person,
    'PUT',
    url(incident, `/investigation/${path}`),
    body,
    current.investigation?.rowVersion,
  );

const CAUSES = {
  method: 'five_whys',
  causes: [
    { kind: 'root', category: 'management_system', statement: 'No check of ladders.' },
    { kind: 'contributing', category: 'site_conditions', statement: 'The floor was wet.' },
  ],
};

/** Classified again as a lost time case, by somebody who handles it. */
async function turnsSerious(incident: IncidentDetail): Promise<void> {
  const now = await detail(incident);

  const raised = await send(
    manager,
    'PUT',
    url(incident, '/classification'),
    {
      class: 'lost_time',
      cases: now.cases.map((one) => ({ caseId: one.id, injuryClass: 'lost_time', lostDays: 3 })),
      emirate: 'dubai',
      reason: 'The worker did not come back.',
    },
    now.rowVersion,
  );
  expect(raised.statusCode, raised.body).toBe(200);
}

/** Started by the officer, written and submitted. */
async function submitted(incident: IncidentDetail): Promise<Investigation> {
  const started = parsed(await start(holder, incident));
  const written = parsed(await step(holder, incident, 'causes', CAUSES, started));
  return parsed(await step(holder, incident, 'submission', {}, written));
}

async function accepted(incident: IncidentDetail): Promise<void> {
  const waiting = await submitted(incident);
  parsed(await step(manager, incident, 'review', { decision: 'accepted' }, waiting));
}

const action = (owner: Person, changes = {}) => ({
  type: 'corrective',
  description: 'Replace the ladder and brief the crew by name at the morning talk.',
  sharedDescription: 'Ladders are replaced.',
  language: 'en',
  ownerOrgId: owner.organisationId,
  dueOn: today(3),
  ...changes,
});

async function added(incident: IncidentDetail, body: object): Promise<IncidentAction> {
  const response = await send(holder, 'POST', url(incident, '/actions'), body);
  expect(response.statusCode, response.body).toBe(201);
  return incidentActionSchema.parse(response.json());
}

const act = (
  person: Person,
  incident: IncidentDetail,
  one: IncidentAction,
  path: string,
  body: object,
) => send(person, 'PUT', url(incident, `/actions/${one.id}/${path}`), body, one.rowVersion);

const acted = async (
  person: Person,
  incident: IncidentDetail,
  one: IncidentAction,
  path: string,
  body: object,
): Promise<IncidentAction> => {
  const response = await act(person, incident, one, path, body);
  expect(response.statusCode, response.body).toBe(200);
  return incidentActionSchema.parse(response.json());
};

const close = async (person: Person, incident: IncidentDetail) =>
  send(person, 'PUT', url(incident, '/closure'), {}, (await detail(incident)).rowVersion);

async function waiveNotices(incident: IncidentDetail): Promise<void> {
  const list = (await get(manager, url(incident, '/notices'))).json<IncidentNoticeList>();
  for (const one of list.items.filter((notice) => notice.status === 'pending')) {
    const response = await send(
      manager,
      'PUT',
      url(incident, `/notices/${one.id}/not-required`),
      { reason: 'Treated on site.' },
      one.rowVersion,
    );
    expect(response.statusCode, response.body).toBe(200);
  }
}

describe('the investigation', () => {
  it('is taken by the officer, not by the client side, the adviser or another contractor', async () => {
    const incident = await classified();
    for (const person of [developer, adviser, rival]) {
      expect([403, 404]).toContain((await start(person, incident)).statusCode);
    }

    const started = parsed(await start(holder, incident));

    expect(started.investigation).toMatchObject({
      level: 'full',
      dueOn: today(7),
      status: 'in_progress',
      investigatorOrgId: holder.organisationId,
    });
    expect((await detail(incident)).status).toBe('investigating');
    await refused(start(holder, await detail(incident)), 409, 'INCIDENT_STAGE_NOT_ALLOWED');
  });

  it('is not read by another company', async () => {
    const incident = await classified();
    await submitted(incident);

    await refused(get(developer, url(incident, '/investigation')), 403);
    await refused(get(adviser, url(incident, '/investigation')), 403);
    await refused(get(rival, url(incident, '/investigation')), 404);
    expect(parsed(await get(manager, url(incident, '/investigation'))).causes).toHaveLength(2);
  });

  it('needs the causes of its level, and texts without a number of a document or an amount', async () => {
    const incident = await classified();
    const started = parsed(await start(holder, incident));
    const root = { ...CAUSES, causes: CAUSES.causes.slice(0, 1) };
    const one = parsed(await step(holder, incident, 'causes', root, started));
    await refused(step(holder, incident, 'submission', {}, one), 422, 'INCIDENT_CAUSES_INCOMPLETE');

    const withText = (statement: string) => ({
      ...CAUSES,
      causes: [{ kind: 'root', category: 'other', statement }],
    });
    await refused(
      step(holder, incident, 'causes', withText('His ID is 784-1990-1234567-1.'), one),
      422,
      'PERSONAL_IDENTIFIER_IN_TEXT',
    );
    await refused(
      step(holder, incident, 'causes', withText('It saved AED 500.'), one),
      422,
      'MONEY_IN_TEXT',
    );
    await refused(step(holder, incident, 'causes', CAUSES, started), 409, 'STALE_VERSION');
  });

  it('takes each step at its own stage only', async () => {
    const incident = await classified();
    const started = parsed(await start(holder, incident));
    const review = { decision: 'accepted' };
    await refused(
      step(manager, incident, 'review', review, started),
      409,
      'INCIDENT_STAGE_NOT_ALLOWED',
    );
    const written = parsed(await step(holder, incident, 'causes', CAUSES, started));
    const waiting = parsed(await step(holder, incident, 'submission', {}, written));
    for (const [path, body] of [
      ['causes', CAUSES],
      ['submission', {}],
    ] as const) {
      await refused(step(holder, incident, path, body, waiting), 409, 'INCIDENT_STAGE_NOT_ALLOWED');
    }
  });

  it('is accepted by another person than the one who investigated a serious one', async () => {
    const incident = await classified();
    const waiting = await submitted(incident);

    await refused(step(holder, incident, 'review', { decision: 'accepted' }, waiting), 403);
    await refused(step(manager, incident, 'review', { decision: 'returned' }, waiting), 422);
    const back = parsed(
      await step(
        manager,
        incident,
        'review',
        { decision: 'returned', reason: 'Say who checks the ladders.' },
        waiting,
      ),
    );
    expect(back.investigation).toMatchObject({
      status: 'in_progress',
      returnedReason: 'Say who checks the ladders.',
    });
    const again = parsed(await step(holder, incident, 'submission', {}, back));
    const done = parsed(await step(manager, incident, 'review', { decision: 'accepted' }, again));
    expect(done.investigation?.status).toBe('accepted');
    expect((await detail(incident)).status).toBe('actions_open');
  });

  it('stays closed to its own investigator when the class is lowered first', async () => {
    const incident = await classified();
    const waiting = await submitted(incident);
    const now = await detail(incident);
    const lowered = await send(
      manager,
      'PUT',
      url(incident, '/classification'),
      {
        class: 'first_aid',
        cases: now.cases.map((one) => ({ caseId: one.id, injuryClass: 'first_aid', lostDays: 0 })),
        emirate: 'dubai',
        reason: 'A second look.',
      },
      now.rowVersion,
    );
    expect(lowered.statusCode, lowered.body).toBe(200);

    await refused(step(holder, incident, 'review', { decision: 'accepted' }, waiting), 403);
  });
});

describe('nobody accepts or closes their own work on a serious incident', () => {
  it('counts whoever wrote a cause or submitted, not only who started it', async () => {
    const second = await colleague(holder, 'hse_manager');
    const incident = await classified();
    const started = parsed(await start(holder, incident));
    const written = parsed(await step(manager, incident, 'causes', CAUSES, started));
    const waiting = parsed(await step(holder, incident, 'submission', {}, written));
    const accept = { decision: 'accepted' };

    await refused(step(manager, incident, 'review', accept, waiting), 403);
    parsed(await step(second, incident, 'review', accept, waiting));
    await refused(close(manager, incident), 403);
    // The other manager wrote nothing, and is stopped by the open notices only.
    await refused(close(second, incident), 409, 'INCIDENT_CLOSE_BLOCKED');
  });

  it('counts whoever did no more than submit it', async () => {
    const incident = await classified();
    const started = parsed(await start(holder, incident));
    const written = parsed(await step(holder, incident, 'causes', CAUSES, started));
    const waiting = parsed(await step(manager, incident, 'submission', {}, written));

    await refused(step(manager, incident, 'review', { decision: 'accepted' }, waiting), 403);
    await refused(close(manager, incident), 403);
  });

  it('still counts the first submitter after a return and another person’s resubmission', async () => {
    const second = await colleague(holder, 'hse_manager');
    const incident = await classified();
    const started = parsed(await start(holder, incident));
    const written = parsed(await step(holder, incident, 'causes', CAUSES, started));
    const first = parsed(await step(manager, incident, 'submission', {}, written));
    const back = { decision: 'returned', reason: 'Say more about the floor.' };
    const returned = parsed(await step(second, incident, 'review', back, first));
    const again = parsed(await step(holder, incident, 'submission', {}, returned));

    await refused(step(manager, incident, 'review', { decision: 'accepted' }, again), 403);
    parsed(await step(second, incident, 'review', { decision: 'accepted' }, again));
    await refused(close(manager, incident), 403);
  });

  it('still counts whoever submitted the minor investigation once it is opened again', async () => {
    const second = await colleague(holder, 'hse_manager');
    const incident = await classified({ injuryClass: 'medical_treatment' });
    const started = parsed(await start(holder, incident));
    const written = parsed(await step(holder, incident, 'causes', CAUSES, started));
    const waiting = parsed(await step(manager, incident, 'submission', {}, written));
    parsed(await step(second, incident, 'review', { decision: 'accepted' }, waiting));
    await turnsSerious(incident);
    const reopened = parsed(await get(holder, url(incident, '/investigation')));
    const again = parsed(await step(holder, incident, 'submission', {}, reopened));

    await refused(step(manager, incident, 'review', { decision: 'accepted' }, again), 403);
  });

  it('asks for a new, full investigation when a minor one turns serious', async () => {
    const incident = await classified({ injuryClass: 'medical_treatment' });
    const started = parsed(await start(manager, incident));
    const written = parsed(await step(manager, incident, 'causes', CAUSES, started));
    const waiting = parsed(await step(manager, incident, 'submission', {}, written));
    // Allowed here: nothing serious happened, as far as anybody knew.
    parsed(await step(manager, incident, 'review', { decision: 'accepted' }, waiting));
    await turnsSerious(incident);

    expect((await detail(incident)).status).toBe('investigating');
    const reopened = parsed(await get(holder, url(incident, '/investigation')));
    expect(reopened.investigation).toMatchObject({
      status: 'in_progress',
      level: 'full',
      dueOn: today(7),
    });
    const again = parsed(await step(holder, incident, 'submission', {}, reopened));
    await refused(step(manager, incident, 'review', { decision: 'accepted' }, again), 403);
  });
});

describe('the actions', () => {
  it('give the owner the full text, everybody else the shared one', async () => {
    const incident = await classified();
    await refused(get(rival, url(incident, '')), 404);
    const body = action(rival);

    const key = randomUUID();
    const first = await send(holder, 'POST', url(incident, '/actions'), body, undefined, key);
    const replay = await send(holder, 'POST', url(incident, '/actions'), body, undefined, key);

    expect(first.statusCode, first.body).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    const read = async (person: Person) =>
      incidentActionListSchema.parse((await get(person, url(incident, '/actions'))).json()).items;
    for (const person of [holder, manager, rival]) {
      expect(await read(person)).toMatchObject([
        { description: body.description, ref: expect.stringMatching(/-A1$/) as string },
      ]);
    }
    for (const person of [developer, adviser]) {
      expect(await read(person)).toMatchObject([
        { description: null, sharedDescription: 'Ladders are replaced.' },
      ]);
    }
    const theirs = incidentDetailSchema.parse((await get(rival, url(incident, ''))).json());
    expect(theirs).toMatchObject({ summary: null, cases: [] });
    const listed = (await get(rival, '/incidents')).json<{ items: { id: string }[] }>();
    expect(listed.items.map((one) => one.id)).toContain(incident.id);
  });

  it('are added by a handling company only, for a company of the project, not in the past', async () => {
    const incident = await classified();
    for (const person of [developer, adviser, rival]) {
      const response = await send(person, 'POST', url(incident, '/actions'), action(rival));
      expect([403, 404], response.body).toContain(response.statusCode);
    }
    const attempt = (changes: object) =>
      send(holder, 'POST', url(incident, '/actions'), { ...action(rival), ...changes });
    await refused(attempt({ dueOn: today(-1) }), 422, 'REFERENCE_INVALID');
    await refused(attempt({ ownerOrgId: randomUUID() }), 422, 'REFERENCE_INVALID');
    // Nobody there could ever say it is done, and the incident could never close.
    for (const person of [developer, adviser]) {
      await refused(attempt({ ownerOrgId: person.organisationId }), 422, 'REFERENCE_INVALID');
    }
    await refused(attempt({ effectivenessCheckOn: today(1) }), 422, 'REFERENCE_INVALID');
    await refused(attempt({ sharedDescription: 'Costs AED 900.' }), 422, 'MONEY_IN_TEXT');
  });

  it('are done by their owner and verified by somebody else', async () => {
    const incident = await classified();
    const theirs = await added(incident, action(rival));
    const ours = await added(incident, action(holder));

    await refused(act(holder, incident, theirs, 'done', {}), 403);
    await refused(act(holder, incident, theirs, 'verification', { decision: 'verified' }), 409);
    const done = await acted(rivalManager, incident, theirs, 'done', { note: 'Replaced.' });
    await refused(act(rivalManager, incident, done, 'verification', { decision: 'verified' }), 403);
    await refused(act(holder, incident, done, 'verification', { decision: 'returned' }), 422);
    const back = await acted(holder, incident, done, 'verification', {
      decision: 'returned',
      reason: 'One ladder is left.',
    });
    expect(back).toMatchObject({ status: 'open', returnedReason: 'One ladder is left.' });
    const again = await acted(rivalManager, incident, back, 'done', {});
    expect(
      await acted(holder, incident, again, 'verification', { decision: 'verified' }),
    ).toMatchObject({ status: 'verified' });

    const mine = await acted(manager, incident, ours, 'done', {});
    await refused(act(manager, incident, mine, 'verification', { decision: 'verified' }), 403);
    await expect(
      run(
        `update incident_actions set status = 'verified', verified_by = done_by,
           verified_at = now() where id = $1`,
        [mine.id],
      ),
    ).rejects.toThrow(/incident_actions_verifier_differs/);
  });
});

describe('closing', () => {
  it('lets only the main contractor start stopped work again, whoever reported', async () => {
    const report = await send(rivalManager, 'POST', '/incidents', {
      reportedKind: 'near_miss',
      occurredAt: new Date(Date.now() - 60_000).toISOString(),
      locationNodeId: await newPlace(),
      summary: 'A load swung over the walkway.',
      sharedSummary: 'A near miss at the crane.',
      summaryLanguage: 'en',
      workStopped: true,
      injured: [],
    });
    expect(report.statusCode, report.body).toBe(201);
    const incident = incidentDetailSchema.parse(report.json());
    const body = { resumedAt: new Date().toISOString(), note: 'The area is made safe.' };
    const resume = (person: Person) =>
      send(person, 'PUT', url(incident, '/work-resumed'), body, incident.rowVersion);

    await refused(resume(rivalManager), 403);
    expect((await resume(manager)).statusCode).toBe(200);
  });

  it('waits for the notices, the work, the investigation, the actions and their effect', async () => {
    const incident = await classified({ workStopped: true });
    const blocked = async (blocker: string) => {
      const response = await close(manager, incident);
      expect(response.statusCode, response.body).toBe(409);
      expect(response.json()).toMatchObject({ code: 'INCIDENT_CLOSE_BLOCKED' });
      expect(response.body).toContain(
        (
          {
            notices: 'authority notice',
            work_not_resumed: 'started again',
            investigation: 'investigation',
            actions: 'verified',
            effectiveness: 'prove',
          } as Record<string, string>
        )[blocker],
      );
    };
    await blocked('notices');
    await waiveNotices(incident);

    await blocked('work_not_resumed');
    const resume = async (person: Person, resumedAt = new Date().toISOString()) =>
      send(
        person,
        'PUT',
        url(incident, '/work-resumed'),
        { resumedAt, note: 'The area is made safe.' },
        (await detail(incident)).rowVersion,
      );
    for (const person of [developer, adviser, rivalManager]) {
      expect([403, 404]).toContain((await resume(person)).statusCode);
    }
    await refused(resume(holder), 403);
    await refused(resume(manager, new Date(0).toISOString()), 422);
    const resumed = await resume(manager);
    expect(resumed.statusCode, resumed.body).toBe(200);
    expect(incidentDetailSchema.parse(resumed.json()).workResumedAt).not.toBeNull();
    await refused(resume(manager), 409, 'INCIDENT_STAGE_NOT_ALLOWED');

    await blocked('investigation');
    await accepted(await detail(incident));

    const check = await added(
      incident,
      action(holder, { type: 'preventive', effectivenessCheckOn: today(3) }),
    );
    await blocked('actions');
    const done = await acted(holder, incident, check, 'done', {});
    const verified = await acted(manager, incident, done, 'verification', {
      decision: 'verified',
    });

    await blocked('effectiveness');
    const result = { result: 'effective' };
    await refused(act(manager, incident, verified, 'effectiveness', result), 409);
    await run(
      `update incident_actions set effectiveness_check_on = current_date - 1 where id = $1`,
      [verified.id],
    );
    await refused(
      act(holder, incident, { ...verified, rowVersion: 99 }, 'effectiveness', result),
      409,
    );
    const [current] = incidentActionListSchema.parse(
      (await get(holder, url(incident, '/actions'))).json(),
    ).items;
    if (current === undefined) throw new Error('No action.');
    await refused(act(holder, incident, current, 'effectiveness', result), 403);
    await acted(manager, incident, current, 'effectiveness', result);

    await refused(close(holder, incident), 403);
    const closed = await close(manager, incident);
    expect(closed.statusCode, closed.body).toBe(200);
    expect(incidentDetailSchema.parse(closed.json())).toMatchObject({ status: 'closed' });
    await refused(
      send(holder, 'POST', url(incident, '/actions'), action(holder)),
      409,
      'INCIDENT_STAGE_NOT_ALLOWED',
    );
    await refused(close(manager, incident), 409);
    const seen = incidentDetailSchema.parse((await get(developer, url(incident, ''))).json());
    expect(seen.closedAt).not.toBeNull();
  });
});

// Last in the file: from here on the project has two main contractors.
describe('a second main contractor', () => {
  it('reads the shared words of another’s incident and handles nothing of it', async () => {
    const other = await company('main_contractor', 'hse_manager');
    const incident = await classified({ workStopped: true });
    await submitted(incident);
    await added(incident, action(holder));
    const now = await detail(incident);

    const seen = incidentDetailSchema.parse((await get(other, url(incident, ''))).json());
    expect(seen).toMatchObject({ summary: null, cases: [] });
    const actions = incidentActionListSchema.parse(
      (await get(other, url(incident, '/actions'))).json(),
    );
    expect(actions.items).toMatchObject([{ description: null }]);
    await refused(get(other, url(incident, '/investigation')), 403);
    const version = now.rowVersion;
    await refused(send(other, 'POST', url(incident, '/actions'), action(holder)), 403);
    await refused(send(other, 'PUT', url(incident, '/closure'), {}, version), 403);
    const resumed = { resumedAt: new Date().toISOString(), note: 'Not ours to say.' };
    await refused(send(other, 'PUT', url(incident, '/work-resumed'), resumed, version), 403);
    const classification = {
      class: 'first_aid',
      cases: now.cases.map((one) => ({ caseId: one.id, injuryClass: 'first_aid', lostDays: 0 })),
      emirate: 'dubai',
      reason: 'Not ours to say.',
    };
    await refused(
      send(other, 'PUT', url(incident, '/classification'), classification, version),
      403,
    );
  });

  it('leaves a third company’s incident to that company when there are two', async () => {
    const second = await company('main_contractor', 'hse_manager');
    const report = await send(rivalManager, 'POST', '/incidents', {
      reportedKind: 'near_miss',
      occurredAt: new Date(Date.now() - 60_000).toISOString(),
      locationNodeId: await newPlace(),
      summary: 'A pallet tipped.',
      sharedSummary: 'A near miss in the yard.',
      summaryLanguage: 'en',
      workStopped: false,
      injured: [],
    });
    expect(report.statusCode, report.body).toBe(201);
    const incident = incidentDetailSchema.parse(report.json());

    // Which of the two would it be? Neither, until somebody says.
    for (const person of [manager, second]) {
      await refused(get(person, url(incident, '/investigation')), 403);
    }
  });

  it('keeps its own incident to itself, also while it is suspended', async () => {
    const other = await company('main_contractor', 'hse_manager');
    const report = await send(other, 'POST', '/incidents', {
      reportedKind: 'near_miss',
      occurredAt: new Date(Date.now() - 60_000).toISOString(),
      locationNodeId: await newPlace(),
      summary: 'A barrier was left open.',
      sharedSummary: 'A near miss at the gate.',
      summaryLanguage: 'en',
      workStopped: false,
      injured: [],
    });
    expect(report.statusCode, report.body).toBe(201);
    const incident = incidentDetailSchema.parse(report.json());
    await run(
      `update participants set status = 'suspended'
        where party_type = 'main_contractor' and organisation_id <> $1`,
      [holder.organisationId],
    );

    // The holder is now the only active main contractor, and still not the one to handle this.
    await refused(get(holder, url(incident, '/investigation')), 403);
  });
});
