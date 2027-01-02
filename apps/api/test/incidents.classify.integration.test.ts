/**
 * Classifying an incident and telling the authority (M08-3a), with real sessions: who may classify,
 * what the database refuses, which notices the rule packs start, and what each company reads.
 */
import {
  incidentDetailSchema,
  incidentNoticeListSchema,
  type IncidentDetail,
  type IncidentNoticeList,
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

const OK = 200;
const CREATED = 201;
const ONE_MINUTE_MS = 60_000;

let manager: Person;
beforeAll(async () => {
  manager = await colleague(holder, 'hse_manager');
});

/** A Dubai site in the DDA zone: the federal notice and the DDA circular both apply. */
const SITE = { emirate: 'dubai', authorityArea: 'dda' } as const;
const EVIDENCE = { sentAt: '', method: 'website', referenceNo: 'MOHRE-77' };

async function reported(injured: readonly Person[] = [holder]): Promise<IncidentDetail> {
  const response = await send(holder, 'POST', '/incidents', {
    reportedKind: 'injury',
    occurredAt: new Date(Date.now() - 60_000).toISOString(),
    locationNodeId: await newPlace(),
    summary: 'A worker fell from a short ladder.',
    sharedSummary: 'A fall on the ground floor.',
    summaryLanguage: 'en',
    workStopped: false,
    injured: injured.map((one) => ({ employerOrgId: one.organisationId })),
  });
  expect(response.statusCode, response.body).toBe(201);
  return incidentDetailSchema.parse(response.json());
}

const classification = (incident: IncidentDetail, injuryClass = 'lost_time', changes = {}) => ({
  class: injuryClass,
  cases: incident.cases.map((one) => ({ caseId: one.id, injuryClass, lostDays: 0 })),
  ...SITE,
  ...changes,
});

const put = (person: Person, url: string, body: object, version: number) =>
  send(person, 'PUT', url, body, version);

const classify = (person: Person, incident: IncidentDetail, body: object) =>
  put(person, `/incidents/${incident.id}/classification`, body, incident.rowVersion);

async function classified(changes = {}, injuryClass = 'lost_time'): Promise<IncidentDetail> {
  const incident = await reported();
  const response = await classify(holder, incident, classification(incident, injuryClass, changes));
  expect(response.statusCode, response.body).toBe(200);
  return incidentDetailSchema.parse(response.json());
}

async function notices(person: Person, id: string): Promise<IncidentNoticeList> {
  const response = await get(person, `/incidents/${id}/notices`);
  expect(response.statusCode, response.body).toBe(200);
  return incidentNoticeListSchema.parse(response.json());
}

const live = (list: IncidentNoticeList) =>
  list.items
    .filter((one) => one.status !== 'superseded')
    .map((one) => `${one.ruleKey.replace('authority.clock.', '')}#${String(one.step)}`)
    .sort();

/** The 48 hour notice of the federal rule. */
const federalTimed = (list: IncidentNoticeList) => {
  const found = list.items.find(
    (one) =>
      one.ruleKey === 'authority.clock.fed_work_injury' &&
      one.step === 1 &&
      one.status !== 'superseded',
  );
  if (found === undefined) throw new Error('No federal notice.');
  return found;
};

const answer = (person: Person, id: string, list: IncidentNoticeList, body: object) => {
  const notice = federalTimed(list);
  return put(person, `/incidents/${id}/notices/${notice.id}/sent`, body, notice.rowVersion);
};

describe('classifying', () => {
  it('sets the classes, the lost days and the history', async () => {
    const incident = await reported();
    const body = classification(incident);
    for (const one of body.cases) one.lostDays = 3;

    const response = await classify(holder, incident, body);

    expect(response.statusCode, response.body).toBe(200);
    expect(incidentDetailSchema.parse(response.json())).toMatchObject({
      status: 'classified',
      class: 'lost_time',
      lostDaysTotal: 3,
      rowVersion: incident.rowVersion + 1,
    });
    const history = await run(
      `select case_id is null as event, class_after from incident_class_history
        where incident_id = $1 order by 1`,
      [incident.id],
    );
    expect(history.rows).toEqual([
      { event: false, class_after: 'lost_time' },
      { event: true, class_after: 'lost_time' },
    ]);
  });

  it('is refused to the client side, the adviser and another contractor', async () => {
    const incident = await reported();
    for (const person of [developer, adviser, rival]) {
      const response = await classify(person, incident, classification(incident));
      expect([403, 404], response.body).toContain(response.statusCode);
    }
  });

  it('refuses classes that do not fit, cases left out and an unknown area', async () => {
    const incident = await reported([holder, rival]);
    const full = classification(incident);
    const cases = [
      [{ ...full, class: 'first_aid' }, 'INCIDENT_NOT_CLASSIFIABLE'],
      [{ ...full, cases: full.cases.slice(1) }, 'REFERENCE_INVALID'],
      [{ ...full, cases: [full.cases[0], full.cases[0]] }, 'REFERENCE_INVALID'],
      [
        { ...full, cases: [{ ...full.cases[0], caseId: randomUUID() }, full.cases[1]] },
        'REFERENCE_INVALID',
      ],
      [{ ...full, authorityArea: 'atlantis' }, 'REFERENCE_INVALID'],
      [
        {
          ...classification(incident, 'medical_treatment'),
          cases: full.cases.map((one) => ({
            ...one,
            injuryClass: 'medical_treatment',
            lostDays: 1,
          })),
        },
        'INCIDENT_NOT_CLASSIFIABLE',
      ],
    ] as const;
    for (const [body, code] of cases) {
      await refused(classify(holder, incident, body), 422, code);
    }
  });

  it('wants a reason to change a class, and keeps money and identity numbers out of it', async () => {
    const incident = await classified();
    const lighter = classification(incident, 'first_aid');
    await refused(classify(holder, incident, lighter), 422, 'INCIDENT_RECLASSIFY_REASON_REQUIRED');
    await refused(
      classify(holder, incident, { ...lighter, reason: 'The claim is AED 5,000.' }),
      422,
      'MONEY_IN_TEXT',
    );
    await refused(
      classify(holder, incident, { ...lighter, reason: 'ID 784-1990-1234567-1.' }),
      422,
      'PERSONAL_IDENTIFIER_IN_TEXT',
    );
  });

  it('wants a reason for a new place or new lost days too', async () => {
    const incident = await classified();
    for (const changed of [
      classification(incident, 'lost_time', { emirate: 'sharjah', authorityArea: undefined }),
      {
        ...classification(incident),
        cases: classification(incident).cases.map((one) => ({ ...one, lostDays: 9 })),
      },
    ]) {
      await refused(
        classify(holder, incident, changed),
        422,
        'INCIDENT_RECLASSIFY_REASON_REQUIRED',
      );
    }
    const same = await classify(holder, incident, classification(incident));
    expect(same.statusCode, same.body).toBe(200);

    const moved = classification(incident, 'lost_time', {
      emirate: 'sharjah',
      authorityArea: undefined,
      reason: 'The gate is over the Sharjah border.',
    });
    const now = incidentDetailSchema.parse(same.json());
    expect((await classify(holder, now, moved)).statusCode).toBe(200);
    const kept = await run(
      `select reason, site_emirate, site_authority_area from incident_class_history
        where incident_id = $1 and case_id is null order by at`,
      [incident.id],
    );
    expect(kept.rows).toEqual([
      { reason: null, site_emirate: 'dubai', site_authority_area: 'dda' },
      {
        reason: 'The gate is over the Sharjah border.',
        site_emirate: 'sharjah',
        site_authority_area: null,
      },
    ]);
  });

  it('refuses a version that somebody else moved on', async () => {
    const incident = await reported();
    expect((await classify(holder, incident, classification(incident))).statusCode).toBe(200);
    await refused(classify(holder, incident, classification(incident)), 409, 'STALE_VERSION');
  });

  it('wants the kind of occurrence for a dangerous one, and starts its limits', async () => {
    const incident = await reported([]);
    const body = classification(incident, 'dangerous_occurrence', {
      emirate: 'sharjah',
      authorityArea: undefined,
    });
    await refused(classify(holder, incident, body), 422, 'INCIDENT_NOT_CLASSIFIABLE');
    const response = await classify(holder, incident, {
      ...body,
      occurrenceType: 'scaffold_collapse',
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(live(await notices(holder, incident.id))).toContain('shj_dangerous_occurrence_notice#1');
  });

  it('refuses a void report, and a notice of it takes no answer', async () => {
    const incident = await classified();
    await run(
      `update incidents set status = 'void', void_reason = 'Entered twice.' where id = $1`,
      [incident.id],
    );
    const moved = { ...incident, rowVersion: incident.rowVersion + 1 };
    await refused(classify(holder, moved, classification(moved)), 422, 'INCIDENT_NOT_CLASSIFIABLE');
    const list = await notices(manager, incident.id);
    const body = { ...EVIDENCE, sentAt: new Date().toISOString() };
    await refused(answer(manager, incident.id, list, body), 409, 'INCIDENT_NOTICE_NOT_PENDING');
  });

  it('is held to the gravest case by the database too', async () => {
    const incident = await classified();
    await expect(
      run(`update incidents set class = 'first_aid' where id = $1`, [incident.id]),
    ).rejects.toThrow(/gravest case/);
  });
});

describe('the authority notices', () => {
  it('names each limit with its source and its mark', async () => {
    const incident = await classified();

    const list = await notices(holder, incident.id);

    expect(list.rulesLoaded).toBe(true);
    expect(live(list)).toEqual([
      'dxb_dda_accident#0',
      'dxb_dda_accident#1',
      'dxb_dda_accident#2',
      'fed_work_injury#0',
      'fed_work_injury#1',
    ]);
    const federal = federalTimed(list);
    expect(federal.sourceTitle).not.toBe('');
    expect(federal.mark).toMatch(/official_source_named|unverified/);
    expect(Date.parse(federal.dueAt ?? '') - Date.parse(incident.occurredAt)).toBe(48 * 3_600_000);
    expect(federal.displayState).toBe('upcoming');
  });

  it('starts none for first aid', async () => {
    const incident = await classified({}, 'first_aid');
    expect((await notices(holder, incident.id)).items).toEqual([]);
  });

  it('follows a new class: pending ones are superseded and an answered one stays', async () => {
    const incident = await classified();
    const sent = await answer(manager, incident.id, await notices(manager, incident.id), {
      ...EVIDENCE,
      sentAt: new Date().toISOString(),
    });
    expect(sent.statusCode, sent.body).toBe(200);

    const again = await classify(holder, incident, {
      ...classification(incident, 'first_aid'),
      reason: 'The doctor found a graze only.',
    });

    expect(again.statusCode, again.body).toBe(200);
    const after = await notices(holder, incident.id);
    expect(live(after)).toEqual(['fed_work_injury#1']);
    expect(after.items.filter((one) => one.status === 'superseded')).toHaveLength(4);
  });

  it('records that a person sent one, and shows the others only that it was sent', async () => {
    const incident = await classified();
    const body = { ...EVIDENCE, sentAt: new Date().toISOString() };
    const response = await answer(manager, incident.id, await notices(manager, incident.id), body);
    expect(response.statusCode, response.body).toBe(200);
    expect(federalTimed(incidentNoticeListSchema.parse(response.json()))).toMatchObject({
      status: 'sent',
      displayState: 'sent',
      method: 'website',
      referenceNo: 'MOHRE-77',
    });
    for (const [who, person] of Object.entries({ developer, adviser, officer: holder })) {
      expect(federalTimed(await notices(person, incident.id)), who).toMatchObject({
        status: 'sent',
        method: null,
        referenceNo: null,
      });
    }
  });

  it('is answered only by a notifier of the company that handles it', async () => {
    const incident = await classified();
    const list = await notices(holder, incident.id);
    const body = { ...EVIDENCE, sentAt: new Date().toISOString() };
    for (const person of [holder, developer, adviser]) {
      const response = await answer(person, incident.id, list, body);
      expect([403, 404], response.body).toContain(response.statusCode);
    }
    expect((await get(rival, `/incidents/${incident.id}/notices`)).statusCode).toBe(404);
  });

  it('refuses a time before the incident or to come, and an identity number', async () => {
    const incident = await classified();
    const list = await notices(manager, incident.id);
    for (const sentAt of [
      new Date(Date.parse(incident.occurredAt) - 1_000),
      new Date(Date.now() + 3_600_000),
    ]) {
      const body = { ...EVIDENCE, sentAt: sentAt.toISOString() };
      await refused(
        answer(manager, incident.id, list, body),
        422,
        'INCIDENT_NOTICE_SENT_OUT_OF_RANGE',
      );
    }
    const body = {
      ...EVIDENCE,
      sentAt: new Date().toISOString(),
      referenceNo: '784-1990-1234567-1',
    };
    await refused(answer(manager, incident.id, list, body), 422, 'PERSONAL_IDENTIFIER_IN_TEXT');
  });

  it('records with its reason that one is not needed, once', async () => {
    const incident = await classified();
    const notice = federalTimed(await notices(manager, incident.id));
    const url = `/incidents/${incident.id}/notices/${notice.id}/not-required`;
    const reason = 'The injured person is not on a work visa of this employer.';

    const response = await put(manager, url, { reason }, notice.rowVersion);

    expect(response.statusCode, response.body).toBe(200);
    expect(federalTimed(incidentNoticeListSchema.parse(response.json()))).toMatchObject({
      status: 'not_required',
      notRequiredReason: reason,
    });
    expect(federalTimed(await notices(developer, incident.id)).notRequiredReason).toBeNull();
    await refused(
      put(manager, url, { reason }, notice.rowVersion + 1),
      409,
      'INCIDENT_NOTICE_NOT_PENDING',
    );
  });

  it('asks again about a waived notice when the facts change, and keeps the reason', async () => {
    const incident = await classified();
    const notice = federalTimed(await notices(manager, incident.id));
    const reason = 'Treated on site and back at work.';
    await put(
      manager,
      `/incidents/${incident.id}/notices/${notice.id}/not-required`,
      { reason },
      notice.rowVersion,
    );

    const worse = await classify(holder, incident, {
      ...classification(incident, 'fatality'),
      reason: 'The injured person died in hospital.',
    });

    expect(worse.statusCode, worse.body).toBe(200);
    const after = (await notices(manager, incident.id)).items.filter(
      (one) => one.ruleKey === notice.ruleKey && one.step === 1,
    );
    expect(after.map((one) => [one.status, one.notRequiredReason]).sort()).toEqual([
      ['pending', null],
      ['superseded', reason],
    ]);
  });

  it('does not let the person who reported a death waive its notice', async () => {
    const response = await send(manager, 'POST', '/incidents', {
      reportedKind: 'injury',
      occurredAt: new Date(Date.now() - 60_000).toISOString(),
      locationNodeId: await newPlace(),
      summary: 'A worker fell from a scaffold.',
      sharedSummary: 'A serious fall.',
      summaryLanguage: 'en',
      workStopped: true,
      injured: [{ employerOrgId: holder.organisationId }],
    });
    const mine = incidentDetailSchema.parse(response.json());
    expect((await classify(holder, mine, classification(mine, 'fatality'))).statusCode).toBe(200);
    const notice = federalTimed(await notices(manager, mine.id));
    const url = `/incidents/${mine.id}/notices/${notice.id}/not-required`;
    const reason = 'No notice is owed.';

    await refused(put(manager, url, { reason }, notice.rowVersion), 403);
    // Nor by taking the class or the place away first.
    const now = incidentDetailSchema.parse((await get(manager, `/incidents/${mine.id}`)).json());
    for (const changed of [
      classification(now, 'first_aid', { reason: 'Only a graze.' }),
      classification(now, 'fatality', { emirate: 'sharjah', reason: 'Another place.' }),
    ]) {
      await refused(classify(manager, now, changed), 403);
    }
    const downgraded = await classify(
      holder,
      now,
      classification(now, 'medical_treatment', { reason: 'A second doctor disagrees.' }),
    );
    expect(downgraded.statusCode, downgraded.body).toBe(200);
    const left = federalTimed(await notices(manager, mine.id));
    await refused(
      put(
        manager,
        `/incidents/${mine.id}/notices/${left.id}/not-required`,
        { reason },
        left.rowVersion,
      ),
      403,
    );
    const other = await colleague(holder, 'hse_manager');
    const theirs = `/incidents/${mine.id}/notices/${left.id}/not-required`;
    expect((await put(other, theirs, { reason }, left.rowVersion)).statusCode).toBe(200);
  });

  it('cannot have its rule rewritten by the application', async () => {
    const granted = await run(
      `select has_column_privilege('pm_app', 'incident_authority_notices', 'due_at', 'UPDATE') as due,
              has_column_privilege('pm_app', 'incident_authority_notices', 'status', 'UPDATE') as status,
              has_table_privilege('pm_app', 'incident_authority_notices', 'DELETE') as gone`,
      [],
    );
    expect(granted.rows).toEqual([{ due: false, status: true, gone: false }]);
  });
});

describe('an incident another company reported', () => {
  /** An enabling contractor reports the injury of its own worker; the main contractor handles it. */
  async function reportedByAnother() {
    const reporter = await company('enabling_contractor', 'hse_officer');
    const response = await send(reporter, 'POST', '/incidents', {
      reportedKind: 'injury',
      occurredAt: new Date(Date.now() - ONE_MINUTE_MS).toISOString(),
      locationNodeId: await newPlace(),
      summary: 'A worker fell from a short ladder.',
      sharedSummary: 'A fall on the ground floor.',
      summaryLanguage: 'en',
      workStopped: false,
      injured: [{ employerOrgId: reporter.organisationId }],
    });
    expect(response.statusCode, response.body).toBe(CREATED);
    return { reporter, id: incidentDetailSchema.parse(response.json()).id };
  }

  const readBy = async (person: Person, id: string) =>
    incidentDetailSchema.parse((await get(person, `/incidents/${id}`)).json());

  it('shows every case to who handles it, who can then classify it', async () => {
    const { id } = await reportedByAnother();

    const seen = await readBy(manager, id);
    expect(seen.cases).toHaveLength(1);
    // The account and the number of the injured stay with the company that reported.
    expect(seen).toMatchObject({ summary: null, personsInjured: null });

    const response = await classify(manager, seen, classification(seen));
    expect(response.statusCode, response.body).toBe(OK);
  });

  it('shows another employer’s cases to nobody who does not handle it', async () => {
    const { id } = await reportedByAnother();
    // Both read the incident, and the adviser holds the right to investigate; neither company
    // reported it or runs the site.
    for (const person of [developer, adviser]) {
      expect((await readBy(person, id)).cases).toEqual([]);
    }
  });
});
