/**
 * W35, blocking issues, through real sessions: the main contractor, the consultant, the client and
 * a second contractor. The oracle of the card is the caller's own register of open blockers.
 */
import { randomUUID } from 'node:crypto';
import type { BlockersWidget, WidgetData } from '@pm/contracts';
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
import { addDays, dubaiDateOf } from '../src/platform/calendar/civil-date.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const LOCATION = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;

const PARTIES = {
  contractor: ['main_contractor', 'project_manager'],
  consultant: ['lead_consultant', 'resident_engineer'],
  client: ['developer', 'developer_representative'],
  rival: ['enabling_contractor', 'project_manager'],
} as const;
type Party = keyof typeof PARTIES;

let fixture: MigratedPostgres;
let app: StartedAuthApp;
const people = {} as Record<Party, Person>;
const browsers = {} as Record<Party, Browser>;
const today = dubaiDateOf(new Date());
const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

const get = (who: Party, url: string) => browsers[who].request('GET', url, {});

async function raise(who: Party, against: Party, title: string, inDays: number): Promise<string> {
  const response = await browsers[who].request(
    'POST',
    `${BASE}/blockers`,
    { 'x-pm-csrf': '1', origin: ORIGIN, 'idempotency-key': `"${randomUUID()}"` },
    undefined,
    {
      clientId: randomUUID(),
      blockedOrgId: people[who].organisationId,
      blockingOrgId: people[against].organisationId,
      reasonCategory: 'preceding_work',
      titleEn: title,
      locationId: LOCATION,
      neededBy: addDays(today, inDays),
      impactLevel: 'high',
      source: { kind: 'manual' },
    },
  );
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ blockerId: string }>().blockerId;
}

async function card(who: Party): Promise<BlockersWidget> {
  const response = await get(who, `${BASE}/widgets/W35/data`);
  expect(response.statusCode, response.body).toBe(200);
  const data = response.json<WidgetData>();
  expect(data).toMatchObject({ widgetId: 'W35', widgetVersion: 2, status: 'ready' });
  if (data.status !== 'ready') throw new Error('W35 is not ready');
  return data.data as unknown as BlockersWidget;
}

/** What the register lists to this party as open, soonest needed first. */
async function register(who: Party): Promise<readonly { id: string; neededBy: string }[]> {
  const response = await get(who, `${BASE}/blockers?status=open&limit=100`);
  expect(response.statusCode, response.body).toBe(200);
  const { items } = response.json<{ items: { id: string; neededBy: string }[] }>();
  return items.toSorted((a, b) => a.neededBy.localeCompare(b.neededBy));
}

beforeAll(async () => {
  fixture = await startMigratedPostgres();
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
  const seats = seatsOn(run, TENANT);
  for (const [name, [partyType, role]] of Object.entries(PARTIES)) {
    people[name as Party] = await seats.seat(PROJECT, { partyType, role });
  }
  for (const name of Object.keys(PARTIES) as Party[]) {
    await run(`update organisations set legal_name_en = $2 where id = $1`, [
      people[name].organisationId,
      name,
    ]);
  }
  // Nobody here is limited to a discipline or a place.
  await run(
    `update project_member_roles set abac_conditions = '{"disciplines": "all", "locations": "all"}'`,
  );
  await run(
    `insert into location_nodes
       (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
     values ($1, $2, $3, 'plot', 'TA', 'Tower A', '/TA', 0, $4, $4)`,
    [LOCATION, TENANT, PROJECT, people.contractor.userId],
  );
  app = await startAuthApp({}, undefined, fixture.createAppDatabase(4));
  for (const name of Object.keys(PARTIES) as Party[]) {
    browsers[name] = new Browser(app);
    await browsers[name].signIn(people[name].subject);
  }
  // Raised far-off first, so that the newest is not the soonest.
  const late = await raise('contractor', 'consultant', 'Late drawing', 0);
  // Nobody raises a blocker for a past day: this one has waited since.
  await run(`update blockers set needed_by = $2 where id = $1`, [late, addDays(today, -2)]);
  for (let n = 1; n <= 5; n += 1) await raise('contractor', 'consultant', `Ceiling ${n}`, 10 + n);
  await raise('rival', 'client', 'Access road', 1);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('the blocking issues on the card', () => {
  it.each(Object.keys(PARTIES) as Party[])(
    'are for the %s the five soonest of their register',
    async (who) => {
      const listed = await register(who);

      const shown = await card(who);

      expect(shown.items.map((item) => item.blockerId)).toEqual(
        listed.slice(0, 5).map((b) => b.id),
      );
      expect(shown.hasMore).toBe(listed.length > 5);
    },
  );

  it('are not the same for two contractors', async () => {
    const titles = async (who: Party) => (await card(who)).items.map((item) => item.titleEn);

    // The other contractor reads nothing of what is between the main contractor and the consultant.
    expect(await titles('rival')).toEqual(['Access road']);
  });

  it('say who blocks whom, since when, and that the first is late', async () => {
    const [first] = (await card('consultant')).items;

    expect(first).toMatchObject({
      titleEn: 'Late drawing',
      neededBy: addDays(today, -2),
      late: true,
      blockedName: 'contractor',
      blockingName: 'consultant',
    });
    expect(first?.link).toBe(`/projects/${PROJECT}/blockers/${first?.blockerId ?? ''}`);
  });

  it.each([
    ['a discipline', '{"disciplines": ["MEC"], "locations": "all"}'],
    ['a place', `{"disciplines": "all", "locations": ["${randomUUID()}"]}`],
  ])('answer as the register does for a seat limited to %s', async (_label, conditions) => {
    const person = await seatsOn(run, TENANT).colleague(
      PROJECT,
      people.consultant,
      'resident_engineer',
    );
    await run(
      `update project_member_roles set abac_conditions = $2
        where project_member_id = (select id from project_members where user_id = $1)`,
      [person.userId, conditions],
    );
    const browser = new Browser(app);
    await browser.signIn(person.subject);

    const register = await browser.request('GET', `${BASE}/blockers?status=open&limit=100`, {});
    const widget = await browser.request('GET', `${BASE}/widgets/W35/data`, {});

    expect(widget.statusCode).toBe(register.statusCode === 200 ? 200 : 404);
    if (register.statusCode !== 200) return;
    const listed = register.json<{ items: { id: string }[] }>().items.map((item) => item.id);
    const data = widget.json<WidgetData>();
    if (data.status !== 'ready') throw new Error('W35 is not ready');
    const shown = (data.data as unknown as BlockersWidget).items.map((item) => item.blockerId);
    expect(listed).toEqual(expect.arrayContaining(shown));
    expect(shown).toHaveLength(Math.min(listed.length, 5));
  });

  it('drop a blocker that is no longer open', async () => {
    const [first] = (await card('contractor')).items;
    await run(
      `update blockers set status = 'cancelled', cancel_reason = 'Error'
        where id = $1`,
      [first?.blockerId],
    );

    const ids = (await card('contractor')).items.map((item) => item.blockerId);

    expect(ids).not.toContain(first?.blockerId);
  });
});
