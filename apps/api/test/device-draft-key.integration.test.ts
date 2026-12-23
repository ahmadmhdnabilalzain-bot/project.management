/**
 * The key that seals the drafts a person keeps on a device (docs/design/offline-drafts.md): real
 * sessions, so that whoever the server says is signed in is the only one who gets it.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

const URL = '/api/auth/draft-key';
const TENANT = randomUUID();
const PROJECT = randomUUID();

let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
let people: ReturnType<typeof seatsOn>;

const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);

async function signedIn(person: Person): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return browser;
}

interface DraftKey {
  readonly owner: string;
  readonly key: string;
}

async function keyOf(browser: Browser): Promise<DraftKey> {
  const response = await browser.request('GET', URL);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<DraftKey>();
}

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name) values ($1, $2, 'Tower')`, [
    PROJECT,
    TENANT,
  ]);
  people = seatsOn(run, TENANT);
  app = await startAuthApp({}, undefined, database);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('the key of the drafts kept on a device', () => {
  it('is the same for one person each time, is never stored, and names its owner', async () => {
    const person = await people.seat(PROJECT);
    const response = await (await signedIn(person)).request('GET', URL);

    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['cache-control']).toContain('no-store');
    const first = response.json<DraftKey>();
    expect(Buffer.from(first.key, 'base64')).toHaveLength(32);
    expect(first.owner).toBe(`${person.userId}:${person.organisationId}`);
    expect(await keyOf(await signedIn(person))).toEqual(first);
  });

  it('is another for another person, of the same company or not', async () => {
    const one = await people.seat(PROJECT);
    const other = await people.seat(PROJECT);

    expect((await keyOf(await signedIn(one))).key).not.toBe(
      (await keyOf(await signedIn(other))).key,
    );
  });

  it('is given to nobody who is not signed in', async () => {
    expect((await new Browser(app).request('GET', URL)).statusCode).toBe(401);
  });

  it('is no longer given to a person who was removed', async () => {
    const person = await people.seat(PROJECT);
    const browser = await signedIn(person);
    await keyOf(browser);

    await run(`update users set deleted_at = now() where id = $1`, [person.userId]);

    expect((await browser.request('GET', URL)).statusCode).toBe(401);
  });

  it('is not given while a person of several companies has chosen none', async () => {
    const person = await people.seat(PROJECT);
    const second = await people.seat(PROJECT);
    await run(`insert into memberships (tenant_id, user_id, organisation_id) values ($1, $2, $3)`, [
      TENANT,
      person.userId,
      second.organisationId,
    ]);

    expect((await (await signedIn(person)).request('GET', URL)).statusCode).toBe(404);
  });
});
