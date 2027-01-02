import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AUTH_LIMITS } from '../src/modules/auth-session/services/rate-limiter.js';
import type { Database } from '../src/platform/database/database.js';
import { holdClockDuringEachTest } from './support/hold-clock.js';
import {
  Browser,
  closeAuthApps,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

/** The phone's token on a business route, against the real tables and row-level security. */
let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
let people: ReturnType<typeof seatsOn>;

const TENANT = randomUUID();
const PROJECT = randomUUID();
const OTHER_PROJECT = randomUUID();

const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);
const devicesOf = (projectId: string) => `/api/v1/projects/${projectId}/attendance-devices`;

/** An access token as Keycloak gives one to the phone app. */
const tokenOf = (sub: string, overrides: Record<string, unknown> = {}) =>
  app.idp.mint({
    sub,
    nonce: 'unused',
    overrides: { aud: ['pm-api'], azp: 'pm-mobile', typ: 'Bearer', ...overrides },
  });

const call = (token: string, url: string, headers: Record<string, string> = {}) =>
  app.app.inject({
    method: 'GET',
    url,
    headers: { authorization: `Bearer ${token}`, ...headers },
  });

const seat = (): Promise<Person> => people.seat(PROJECT);

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(
    `insert into projects (id, tenant_id, name) values ($1, $2, 'Tower'), ($3, $2, 'Mall')`,
    [PROJECT, TENANT, OTHER_PROJECT],
  );
  people = seatsOn(run, TENANT);
  app = await startAuthApp({ OIDC_MOBILE_CLIENT_ID: 'pm-mobile' }, undefined, database);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('a phone token on a project route', () => {
  it('reaches the project of the seat, and no other', async () => {
    const token = tokenOf((await seat()).subject);

    const own = await call(token, devicesOf(PROJECT));

    expect(own.statusCode, own.body).toBe(200);
    expect((await call(token, devicesOf(OTHER_PROJECT))).statusCode).toBe(404);
  });

  it('loses the seat as soon as it is removed, with the same token', async () => {
    const person = await seat();
    const token = tokenOf(person.subject);
    await run(`update project_members set deleted_at = now() where participant_id = $1`, [
      person.participantId,
    ]);

    expect((await call(token, devicesOf(PROJECT))).statusCode).toBe(404);
  });

  it('is nobody once the person is removed', async () => {
    const person = await seat();
    const token = tokenOf(person.subject);
    await run(`update users set deleted_at = now() where id = $1`, [person.userId]);

    expect((await call(token, devicesOf(PROJECT))).statusCode).toBe(401);
  });

  it('needs no cross-site header to write: it carries no cookie authority', async () => {
    const token = tokenOf((await seat()).subject);

    const response = await app.app.inject({
      method: 'POST',
      url: `/api/v1/projects/${PROJECT}/attachments`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        recordType: 'no_such_record',
        recordId: randomUUID(),
        filename: 'drawing.pdf',
        contentType: 'application/pdf',
        sizeBytes: 1,
      },
    });

    // Past the guard: the answer is the service's, about the record.
    expect(response.statusCode, response.body).toBe(422);
  });

  it('refuses a send written under another sign-in', async () => {
    const token = tokenOf((await seat()).subject);

    const response = await call(token, devicesOf(PROJECT), {
      'x-pm-acting-as': `${randomUUID()}:${randomUUID()}`,
    });

    expect(response.statusCode).toBe(409);
  });

  it.each([
    ['a token of the web client', { azp: 'pm-web' }],
    ['a token for something else', { aud: ['account'] }],
    ['an ID token', { typ: 'ID' }],
    ['an expired token', { exp: 1 }],
    ['a person who never signed in', { sub: randomUUID() }],
  ])('answers 401 to %s', async (_name, overrides) => {
    const person = await seat();

    const response = await call(tokenOf(person.subject, overrides), devicesOf(PROJECT));

    expect(response.statusCode, response.body).toBe(401);
  });

  it('never falls back to the cookie beside a bad token', async () => {
    const person = await seat();
    const browser = new Browser(app);
    await browser.signIn(person.subject);

    const response = await browser.request('GET', devicesOf(PROJECT), {
      authorization: 'Bearer nonsense',
    });

    expect(response.statusCode, response.body).toBe(401);
  });

  it('is refused where the installation has no phone app', async () => {
    const person = await seat();
    const webOnly = await startAuthApp({}, undefined, database);
    const token = webOnly.idp.mint({
      sub: person.subject,
      nonce: 'unused',
      overrides: { aud: ['pm-api'], azp: 'pm-mobile', typ: 'Bearer' },
    });

    const response = await webOnly.app.inject({
      method: 'GET',
      url: devicesOf(PROJECT),
      headers: { authorization: `Bearer ${token}` },
    });

    expect(response.statusCode).toBe(401);
  });
});

describe('what the phone asks first', () => {
  it('tells anybody how to sign in, and nothing else', async () => {
    const response = await app.app.inject({ method: 'GET', url: '/api/mobile/installation' });

    expect(response.statusCode, response.body).toBe(200);
    expect(Object.keys(response.json()).sort()).toEqual([
      'clientId',
      'issuer',
      'minimumAppVersion',
    ]);
  });

  it('lists the projects of the signed-in person', async () => {
    const person = await seat();

    const response = await call(tokenOf(person.subject), '/api/v1/mobile/me');

    expect(response.statusCode, response.body).toBe(200);
    // Nothing on the way may keep a person's name and projects (conventions, caching).
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toMatchObject({
      userId: person.userId,
      organisationId: person.organisationId,
      projects: [{ projectId: PROJECT }],
    });
  });

  it('asks which company when there are two, and takes only one of them', async () => {
    const person = await seat();
    const second = await people.secondCompany(person, OTHER_PROJECT);
    const token = tokenOf(person.subject);
    const me = async (company?: string) =>
      (
        await call(
          token,
          '/api/v1/mobile/me',
          company === undefined ? {} : { 'x-pm-company': company },
        )
      ).json<{ organisationId: string | null; projects: { projectId: string }[] }>();

    expect(await me()).toMatchObject({ organisationId: null, projects: [] });
    expect(await me(second)).toMatchObject({
      organisationId: second,
      projects: [{ projectId: OTHER_PROJECT }],
    });
    expect(await me(randomUUID())).toMatchObject({ organisationId: null, projects: [] });
  });

  it('answers 401 without a token, and 404 where there are no phones', async () => {
    expect((await app.app.inject({ method: 'GET', url: '/api/v1/mobile/me' })).statusCode).toBe(
      401,
    );
    const webOnly = await startAuthApp({}, undefined, database);
    for (const url of ['/api/mobile/installation', '/api/v1/mobile/me']) {
      expect((await webOnly.app.inject({ method: 'GET', url })).statusCode, url).toBe(404);
    }
  });
});

describe('how often one address may ask, before any token is read', () => {
  holdClockDuringEachTest();

  it.each([
    [
      'how to sign in',
      '/api/mobile/installation',
      AUTH_LIMITS.mobileInstallation,
      200,
      '192.0.2.1',
    ],
    ['a bad token', '/api/v1/mobile/me', AUTH_LIMITS.mobileMe, 401, '192.0.2.2'],
  ])('answers 429 with a time to wait: %s', async (_name, url, { perIp }, until, remoteAddress) => {
    // An address of its own: the other tests of this file share the default one.
    const ask = () =>
      app.app.inject({
        method: 'GET',
        url,
        remoteAddress,
        headers: { authorization: 'Bearer a.b.c' },
      });
    for (let call = 0; call < perIp; call += 1) expect((await ask()).statusCode).toBe(until);

    const refused = await ask();

    expect(refused.statusCode, refused.body).toBe(429);
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
  });
});
