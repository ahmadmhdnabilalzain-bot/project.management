import { randomUUID } from 'node:crypto';
import {
  sessionResponseSchema,
  projectListResponseSchema,
  projectDetailSchema,
} from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AUTH_LIMITS } from '../src/modules/auth-session/services/rate-limiter.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { holdClockDuringEachTest } from './support/hold-clock.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

/** What the web reads to build the picker, the header and the menu, against the real tables. */
let fixture: MigratedPostgres;
let app: StartedAuthApp;
let people: ReturnType<typeof seatsOn>;

const TENANT = randomUUID();
const TOWER = randomUUID();
const MALL = randomUUID();
const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(
    `insert into projects (id, tenant_id, name) values ($1, $2, 'Tower'), ($3, $2, 'Mall')`,
    [TOWER, TENANT, MALL],
  );
  people = seatsOn(run, TENANT);
  app = await startAuthApp({}, undefined, fixture.createAppDatabase(4));
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

async function signedIn(person: Person): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return browser;
}

const projectsOf = async (browser: Browser) => {
  const response = await browser.request('GET', '/api/auth/projects');
  expect(response.statusCode, response.body).toBe(200);
  return projectListResponseSchema.parse(response.json()).projects;
};

const userOf = async (browser: Browser) => {
  const body = sessionResponseSchema.parse(
    (await browser.request('GET', '/api/auth/session')).json(),
  );
  if (!body.authenticated) throw new Error('not signed in');
  return body.user;
};

const choose = (browser: Browser, organisationId: string) =>
  browser.csrfJson('POST', '/api/auth/organisation', { organisationId });

describe('who the session is', () => {
  it('reports the name, the language and the one company', async () => {
    const person = await people.seat(TOWER);

    const user = await userOf(await signedIn(person));

    expect(user).toMatchObject({
      displayName: 'Person',
      locale: 'ar',
      organisationId: person.organisationId,
      organisations: [{ organisationId: person.organisationId, name: 'Org' }],
    });
  });

  it('ends the session of a removed user', async () => {
    const person = await people.seat(TOWER);
    const browser = await signedIn(person);
    await run(`update users set deleted_at = now() where id = $1`, [person.userId]);

    const response = await browser.request('GET', '/api/auth/session');

    expect(response.statusCode, response.body).toBe(401);
    expect(response.json()).toMatchObject({ code: 'SESSION_REVOKED' });
  });
});

describe('the project picker', () => {
  it('lists the projects the person has a seat on, with the party type', async () => {
    const person = await people.seat(TOWER);
    await people.alsoSeat(person, MALL);

    const projects = await projectsOf(await signedIn(person));

    expect(projects.map((project) => [project.name, project.partyType, project.suspended])).toEqual(
      [
        ['Mall', 'main_contractor', false],
        ['Tower', 'main_contractor', false],
      ],
    );
  });

  it('leaves out a seat that gives no access and marks a suspended one', async () => {
    const person = await people.seat(TOWER);
    await people.alsoSeat(person, MALL);
    await run(`update participants set status = 'removed' where id = $1`, [person.participantId]);
    await run(
      `update participants set status = 'suspended' where organisation_id = $1 and project_id = $2`,
      [person.organisationId, MALL],
    );

    const projects = await projectsOf(await signedIn(person));

    expect(projects.map((project) => [project.projectId, project.suspended])).toEqual([
      [MALL, true],
    ]);
  });

  it('answers 401 without a session', async () => {
    const response = await new Browser(app).request('GET', '/api/auth/projects');

    expect(response.statusCode).toBe(401);
  });
});

describe('the project code', () => {
  it('comes with the list and the detail, and is null for a project without one', async () => {
    await run(`update projects set code = 'TWR1' where id = $1`, [TOWER]);
    const person = await people.seat(TOWER);
    await people.alsoSeat(person, MALL);
    const browser = await signedIn(person);

    const projects = await projectsOf(browser);
    const detail = await browser.request('GET', `/api/auth/projects/${TOWER}`);

    expect(projects.map((project) => [project.name, project.code])).toEqual([
      ['Mall', null],
      ['Tower', 'TWR1'],
    ]);
    expect(projectDetailSchema.parse(detail.json()).code).toBe('TWR1');
  });
});

describe('one project', () => {
  it('lists the permissions of the seat', async () => {
    const browser = await signedIn(await people.seat(TOWER));

    const response = await browser.request('GET', `/api/auth/projects/${TOWER}`);

    expect(response.statusCode, response.body).toBe(200);
    const project = projectDetailSchema.parse(response.json());
    expect(project.permissions).toContain('rfi:view');
    expect(project.permissions).toContain('rfi:create');
  });

  it.each([
    ['a project with no seat', MALL],
    ['an unknown project', randomUUID()],
    ['a malformed id', 'nope'],
  ])('answers 404 for %s', async (_label, projectId) => {
    const browser = await signedIn(await people.seat(TOWER));

    const response = await browser.request('GET', `/api/auth/projects/${projectId}`);

    expect(response.statusCode).toBe(404);
  });
});

describe('a person in two companies', () => {
  async function twoCompanies() {
    const person = await people.seat(TOWER);
    const second = await people.secondCompany(person, MALL);
    return { person, second, browser: await signedIn(person) };
  }

  it('has no company and no projects until one is chosen', async () => {
    const { browser } = await twoCompanies();

    expect((await userOf(browser)).organisationId).toBeNull();
    expect(await projectsOf(browser)).toEqual([]);
  });

  it('keeps the chosen company in the session', async () => {
    const { browser, second } = await twoCompanies();

    expect((await choose(browser, second)).statusCode).toBe(200);

    expect((await userOf(browser)).organisationId).toBe(second);
    expect((await projectsOf(browser)).map((project) => project.projectId)).toEqual([MALL]);
  });

  it('refuses a company the person does not belong to', async () => {
    const { browser } = await twoCompanies();

    const response = await choose(browser, (await people.seat(TOWER)).organisationId);

    expect(response.statusCode).toBe(404);
    expect((await userOf(browser)).organisationId).toBeNull();
  });

  it('forgets a choice once that membership is gone', async () => {
    const { browser, second, person } = await twoCompanies();
    await choose(browser, second);
    await run(`update memberships set deleted_at = now() where organisation_id = $1`, [second]);

    expect((await userOf(browser)).organisationId).toBe(person.organisationId);
  });

  it('needs the CSRF header to choose', async () => {
    const { browser, second } = await twoCompanies();

    const response = await browser.request('POST', '/api/auth/organisation', { origin: ORIGIN });

    expect(response.statusCode).toBe(403);
    expect((await userOf(browser)).organisationId).not.toBe(second);
  });

  it.each([
    ['no company', {}],
    ['an identifier that is none', { organisationId: 'second' }],
    ['another field', { organisationId: TOWER, userId: TOWER }],
  ])('answers 400 with the usual problem to %s', async (_case, body) => {
    const { browser } = await twoCompanies();

    const response = await browser.csrfJson('POST', '/api/auth/organisation', body);

    expect(response.statusCode, response.body).toBe(400);
    expect(response.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('a removed user', () => {
  it.each([
    ['the project list', (browser: Browser) => browser.request('GET', '/api/auth/projects')],
    ['one project', (browser: Browser) => browser.request('GET', `/api/auth/projects/${TOWER}`)],
    ['choosing a company', (browser: Browser) => choose(browser, randomUUID())],
  ])('loses the session at %s', async (_label, ask) => {
    const person = await people.seat(TOWER);
    const browser = await signedIn(person);
    await run(`update users set deleted_at = now() where id = $1`, [person.userId]);

    const response = await ask(browser);

    expect(response.statusCode, response.body).toBe(401);
    expect(response.json()).toMatchObject({ code: 'SESSION_REVOKED' });
  });
});

/** Routes over the person's own data name no project: the chosen company is what they act for. */
describe('the own-data routes in a browser', () => {
  const UNREAD = '/api/v1/me/notifications/unread-count';
  const readAll = async (browser: Browser) =>
    browser.csrfJson('POST', '/api/v1/me/notifications/read-all', {
      upToSeq: 1,
      organisationId: (await userOf(browser)).organisationId,
    });

  it('serve a signed-in person', async () => {
    const browser = await signedIn(await people.seat(TOWER));

    const unread = await browser.request('GET', UNREAD);

    expect(unread.statusCode, unread.body).toBe(200);
    expect(unread.json()).toEqual({ count: 0, capped: false });
    expect((await readAll(browser)).statusCode).toBe(204);
  });

  it('ask a person in two companies to choose one first', async () => {
    const person = await people.seat(TOWER);
    const second = await people.secondCompany(person, MALL);
    const browser = await signedIn(person);

    expect((await browser.request('GET', UNREAD)).statusCode).toBe(403);
    await choose(browser, second);
    expect((await browser.request('GET', UNREAD)).statusCode).toBe(200);
  });

  it('end the session of a removed user', async () => {
    const person = await people.seat(TOWER);
    const browser = await signedIn(person);
    await run(`update users set deleted_at = now() where id = $1`, [person.userId]);

    const response = await browser.request('GET', UNREAD);

    expect(response.statusCode, response.body).toBe(401);
    expect(response.json()).toMatchObject({ code: 'SESSION_REVOKED' });
  });

  it('need the CSRF header to mark as read', async () => {
    const browser = await signedIn(await people.seat(TOWER));

    const response = await browser.request('POST', '/api/v1/me/notifications/read-all', {
      origin: ORIGIN,
    });

    expect(response.statusCode).toBe(403);
  });

  it.each([
    ['refuse a change when every seat of the company is suspended', [TOWER, MALL], 403],
    ['allow it while one seat is still active', [TOWER], 204],
  ])('%s', async (_label, suspendedOn, status) => {
    const person = await people.seat(TOWER);
    await people.alsoSeat(person, MALL);
    await run(
      `update participants set status = 'suspended'
       where organisation_id = $1 and project_id = any($2)`,
      [person.organisationId, suspendedOn],
    );
    const browser = await signedIn(person);

    expect((await browser.request('GET', UNREAD)).statusCode).toBe(200);
    expect((await readAll(browser)).statusCode).toBe(status);
  });
});

/** An appointment on record only has no login, also for a person who signs in for another company. */
describe('a company on record only', () => {
  async function loginAndRecordOnly() {
    const person = await people.seat(TOWER);
    const recordOnly = await people.secondCompany(person, MALL);
    // The database allows no project seat on a record-only appointment: only the membership is left.
    const seatOfSecond = `(select m.id from project_members m
      join participants p on p.id = m.participant_id where p.organisation_id = $1)`;
    await run(`delete from project_member_roles where project_member_id in ${seatOfSecond}`, [
      recordOnly,
    ]);
    await run(`delete from project_members where id in ${seatOfSecond}`, [recordOnly]);
    await run(`update organisations set party_types = '{testing_lab}' where id = $1`, [recordOnly]);
    await run(
      `update participants set party_type = 'testing_lab', access_mode = 'record_only'
       where organisation_id = $1`,
      [recordOnly],
    );
    return { person, recordOnly, browser: await signedIn(person) };
  }

  it('is not offered, and cannot be chosen', async () => {
    const { browser, person, recordOnly } = await loginAndRecordOnly();

    const user = await userOf(browser);

    expect(user.organisations.map((organisation) => organisation.organisationId)).toEqual([
      person.organisationId,
    ]);
    expect(user.organisationId).toBe(person.organisationId);
    expect((await choose(browser, recordOnly)).statusCode).toBe(404);
  });

  it('gives no project and no principal on its appointment', async () => {
    const { browser } = await loginAndRecordOnly();

    expect((await projectsOf(browser)).map((project) => project.projectId)).toEqual([TOWER]);
    expect((await browser.request('GET', `/api/auth/projects/${MALL}`)).statusCode).toBe(404);
  });
});

describe('the company a project is worked in', () => {
  it('is named with the project, whichever company is chosen', async () => {
    const person = await people.seat(TOWER);
    const second = await people.secondCompany(person, MALL);
    const browser = await signedIn(person);
    await choose(browser, second);

    const response = await browser.request('GET', `/api/auth/projects/${TOWER}`);

    expect(projectDetailSchema.parse(response.json()).organisationId).toBe(person.organisationId);
  });
});

/** Only a seat that gives access says whether the company is suspended. */
describe('a suspended company on the own-data routes', () => {
  const READ_ALL = '/api/v1/me/notifications/read-all';
  const readAll = (browser: Browser, organisationId: string) =>
    browser.csrfJson('POST', READ_ALL, { upToSeq: 1, organisationId });
  const setStatus = (organisationId: string, projectId: string, status: string) =>
    run(`update participants set status = $1 where organisation_id = $2 and project_id = $3`, [
      status,
      organisationId,
      projectId,
    ]);

  it.each(['removed', 'invited'])(
    'stays refused when its other seat is %s and gives no access',
    async (other) => {
      const person = await people.seat(TOWER);
      await people.alsoSeat(person, MALL);
      await setStatus(person.organisationId, TOWER, 'suspended');
      await setStatus(person.organisationId, MALL, other);

      const response = await readAll(await signedIn(person), person.organisationId);

      expect(response.statusCode, response.body).toBe(403);
    },
  );

  it('is not suspended when no seat gives access at all', async () => {
    const person = await people.seat(TOWER);
    await setStatus(person.organisationId, TOWER, 'removed');

    const response = await readAll(await signedIn(person), person.organisationId);

    expect(response.statusCode, response.body).toBe(204);
  });

  it('is judged by the chosen company only', async () => {
    const person = await people.seat(TOWER);
    const second = await people.secondCompany(person, MALL);
    await setStatus(second, MALL, 'suspended');
    const browser = await signedIn(person);

    await choose(browser, person.organisationId);
    expect((await readAll(browser, person.organisationId)).statusCode).toBe(204);
    await choose(browser, second);
    expect((await readAll(browser, second)).statusCode).toBe(403);
  });

  it('shows on the project', async () => {
    const person = await people.seat(TOWER);
    await setStatus(person.organisationId, TOWER, 'suspended');

    const response = await (await signedIn(person)).request('GET', `/api/auth/projects/${TOWER}`);

    expect(projectDetailSchema.parse(response.json()).suspended).toBe(true);
  });

  it('refuses to mark another company’s notices from a screen left open', async () => {
    const person = await people.seat(TOWER);
    const second = await people.secondCompany(person, MALL);
    const browser = await signedIn(person);
    await choose(browser, second);

    const response = await readAll(browser, person.organisationId);

    expect(response.statusCode, response.body).toBe(409);
    expect(response.json()).toMatchObject({ code: 'CONFLICT' });
  });
});

describe('a company or membership that no longer counts', () => {
  it.each([
    [
      'the membership is no longer active',
      `update memberships set status = 'inactive' where organisation_id = $1`,
    ],
    ['the company is deleted', `update organisations set deleted_at = now() where id = $1`],
  ])('gives no project when %s', async (_label, statement) => {
    const person = await people.seat(TOWER);
    const browser = await signedIn(person);
    await run(statement, [person.organisationId]);

    expect((await userOf(browser)).organisations).toEqual(
      expect.not.arrayContaining([
        expect.objectContaining({ organisationId: person.organisationId }),
      ]),
    );
    expect(await projectsOf(browser)).toEqual([]);
    expect((await browser.request('GET', `/api/auth/projects/${TOWER}`)).statusCode).toBe(404);
  });
});

describe('the three routes of the picker', () => {
  const routes = [
    ['the project list', (browser: Browser) => browser.request('GET', '/api/auth/projects')],
    ['one project', (browser: Browser) => browser.request('GET', `/api/auth/projects/${TOWER}`)],
    ['the choice', (browser: Browser) => choose(browser, randomUUID())],
  ] as const;

  it.each(routes)('tell no cache to keep %s', async (_label, ask) => {
    const response = await ask(await signedIn(await people.seat(TOWER)));

    expect(response.headers['cache-control']).toBe('no-store');
  });

  describe('within one minute', () => {
    holdClockDuringEachTest();

    const limits: Record<(typeof routes)[number][0], number> = {
      'the project list': AUTH_LIMITS.projects.perClient,
      'one project': AUTH_LIMITS.projects.perClient,
      'the choice': AUTH_LIMITS.organisation.perClient,
    };

    it.each(routes)('limit how often one client asks for %s', async (label, ask) => {
      const browser = await signedIn(await people.seat(TOWER));
      const limit = limits[label];
      const statuses: number[] = [];
      for (let call = 0; call <= limit; call += 1) {
        statuses.push((await ask(browser)).statusCode);
      }

      expect(statuses.indexOf(429)).toBe(limit);
    });
  });

  it('writes a choice of company into the tenant’s audit chain', async () => {
    const person = await people.seat(TOWER);
    const second = await people.secondCompany(person, MALL);

    await choose(await signedIn(person), second);

    const { rows } = await run(`select * from audit_event where tenant_id = $1 and actor_id = $2`, [
      TENANT,
      person.userId,
    ]);
    expect(JSON.stringify(rows)).toContain('auth.organisation.chosen');
  });
});
