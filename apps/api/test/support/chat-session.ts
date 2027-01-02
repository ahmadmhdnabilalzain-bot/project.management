import { randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { KEY_PORT } from '../../src/platform/crypto/crypto.tokens.js';
import {
  Browser,
  closeAuthApps,
  type LogCapture,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './migrated-postgres.js';
import { type Person, seatsOn } from './seats.js';
import { keyPort } from './signature-commit.js';

/** Chat through its routes, as people who really sign in: each party, and one who is outside. */
export let fixture: MigratedPostgres;
export let app: StartedAuthApp;
export let database: ReturnType<MigratedPostgres['createAppDatabase']>;
export let people: ReturnType<typeof seatsOn>;

export const TENANT = randomUUID();
export const PROJECT = randomUUID();
export const OTHER_PROJECT = randomUUID();
export const CHAT = `/api/v1/projects/${PROJECT}/chat`;

export const run = <Row extends object = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
) => fixture.adminPool.query<Row>(text, values);

export interface Signed {
  readonly person: Person;
  readonly browser: Browser;
}

/** A role that fits each kind of company, so that the person is a real user of the product. */
const ROLE_OF: Readonly<Record<string, string>> = {
  developer: 'developer_representative',
  lead_consultant: 'lead_consultant_design_manager',
  main_contractor: 'project_manager',
  supervision_consultant: 'consultant_document_controller',
};

export async function signedIn(
  name: string,
  partyType: string,
  project = PROJECT,
  role = ROLE_OF[partyType],
): Promise<Signed> {
  const person = await people.seat(project);
  await run(`update users set display_name = $2 where id = $1`, [person.userId, name]);
  await run(`update participants set party_type = $2 where id = $1`, [
    person.participantId,
    partyType,
  ]);
  await run(
    // A consultant's role is held to disciplines and locations, as on a real project.
    `update project_member_roles set role_key = $2,
            abac_conditions = '{"disciplines": ["STR"], "locations": "all"}'
      where project_member_id in (select id from project_members where user_id = $1)`,
    [person.userId, role],
  );
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return { person, browser };
}

export let consultant: Signed;
export let client: Signed;
export let contractor: Signed;
export let outsider: Signed;

export async function startChatSession(logs?: LogCapture): Promise<void> {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  for (const id of [PROJECT, OTHER_PROJECT]) {
    await run(`insert into projects (id, tenant_id, name) values ($1, $2, 'Tower')`, [id, TENANT]);
  }
  people = seatsOn(run, TENANT);
  database = fixture.createAppDatabase(4);
  app = await startAuthApp(
    logs === undefined ? {} : { LOG_LEVEL: 'trace' },
    logs,
    database,
    [],
    (builder) => {
      builder.overrideProvider(KEY_PORT).useValue(keyPort);
    },
  );
  consultant = await signedIn('Consultant', 'lead_consultant');
  client = await signedIn('Client', 'developer');
  contractor = await signedIn('Contractor', 'main_contractor');
  outsider = await signedIn('Outsider', 'lead_consultant', OTHER_PROJECT);
}

export async function stopChatSession(): Promise<void> {
  vi.useRealTimers();
  await closeAuthApps();
  await fixture.stop();
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export const call = (
  who: Signed,
  method: Method,
  path: string,
  payload?: object,
  headers: Record<string, string> = {},
) =>
  who.browser.request(
    method,
    `${CHAT}${path}`,
    { 'x-pm-csrf': '1', origin: ORIGIN, ...headers },
    undefined,
    payload,
  );

export const open = (who: Signed, other: Signed) =>
  call(who, 'POST', '/dms', { targetUserId: other.person.userId });

export const post = (who: Signed, conversation: string, body: string, key: string = randomUUID()) =>
  call(
    who,
    'POST',
    `/conversations/${conversation}/messages`,
    { body, clientMsgId: randomUUID() },
    { 'idempotency-key': `"${key}"` },
  );

export const read = (who: Signed, conversation: string, query = '') =>
  call(who, 'GET', `/conversations/${conversation}/messages${query}`);

export const idOf = (response: { json(): unknown }) => (response.json() as { id: string }).id;

export async function conversationOf(a: Signed, b: Signed): Promise<string> {
  const response = await open(a, b);
  expect([200, 201], response.body).toContain(response.statusCode);
  return idOf(response);
}
