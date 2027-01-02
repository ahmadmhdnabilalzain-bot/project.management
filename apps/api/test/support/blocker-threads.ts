/** Blockers with their threads: the people and records the thread tests share. */
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { Browser, ORIGIN } from './auth-session-harness.js';
import {
  app,
  call,
  consultant,
  contractor,
  people,
  PROJECT,
  run,
  type Signed,
  signedIn,
  startChatSession,
  stopChatSession,
  TENANT,
} from './chat-session.js';

const LOCATION = randomUUID();
export const ELSEWHERE = randomUUID();
/** Holds the register's permissions, and is not shown the blocker. */
export let bystander: Signed;
export let blocker: string;

export async function startBlockerThreads(): Promise<void> {
  await startChatSession();
  await run(`update projects set code = 'TWR' where id = $1`, [PROJECT]);
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'Work', 'contract', $3)`,
    [TENANT, PROJECT, randomUUID()],
  );
  await run(
    `insert into location_nodes
       (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
     values ($1, $2, $3, 'plot', 'TA', 'Tower A', '/TA', 0, $4, $4),
            ($5, $2, $3, 'plot', 'TB', 'Tower B', '/TB', 0, $4, $4)`,
    [LOCATION, TENANT, PROJECT, contractor.person.userId, ELSEWHERE],
  );
  await run(
    `update project_member_roles set role_key = 'resident_engineer' where project_member_id in
       (select id from project_members where user_id = $1)`,
    [consultant.person.userId],
  );
  bystander = await engineer('Bystander');
  await limitTo(bystander, [ELSEWHERE]);
  blocker = await raised();
}
export const stopBlockerThreads = stopChatSession;

/**
 * A resident engineer sees the blockers of the places their role names. Naming another place
 * takes this one out of the register for them, whatever their company is.
 */
export async function limitTo(
  { person }: Signed,
  locations: 'all' | readonly string[],
): Promise<void> {
  await run(
    `update project_member_roles set abac_conditions = $2
      where project_member_id in (select id from project_members where user_id = $1)`,
    [person.userId, JSON.stringify({ disciplines: ['STR'], locations })],
  );
}

export const engineer = (name: string) =>
  signedIn(name, 'lead_consultant', PROJECT, 'resident_engineer');

export async function raised(): Promise<string> {
  const created = await contractor.browser.request(
    'POST',
    `/api/v1/projects/${PROJECT}/blockers`,
    { 'x-pm-csrf': '1', origin: ORIGIN, 'idempotency-key': `"${randomUUID()}"` },
    undefined,
    {
      clientId: randomUUID(),
      blockedOrgId: contractor.person.organisationId,
      blockingOrgId: consultant.person.organisationId,
      reasonCategory: 'preceding_work',
      titleEn: 'Ceiling not ready',
      locationId: LOCATION,
      neededBy: '2099-01-01',
      impactLevel: 'high',
      source: { kind: 'manual' },
    },
  );
  expect(created.statusCode, created.body).toBe(201);
  return created.json<{ blockerId: string }>().blockerId;
}

export type Scope = 'shared' | 'internal';
export const threads = (id: string) => `/records/blocker/${id}/threads`;

export const post = (
  who: Signed,
  id: string,
  scope: Scope,
  body: string,
  key: string = randomUUID(),
) =>
  call(
    who,
    'POST',
    `${threads(id)}/${scope}/messages`,
    { body, clientMsgId: randomUUID() },
    { 'idempotency-key': `"${key}"` },
  );

/** A second person of somebody's company, signed in. */
export async function colleagueOf({ person }: Signed, name: string): Promise<Signed> {
  const colleague = await people.colleague(PROJECT, person, 'resident_engineer');
  await run(`update users set display_name = $2 where id = $1`, [colleague.userId, name]);
  await run(
    `update project_member_roles set abac_conditions = '{"disciplines": ["STR"], "locations": "all"}'
      where project_member_id in (select id from project_members where user_id = $1)`,
    [colleague.userId],
  );
  const browser = new Browser(app);
  await browser.signIn(colleague.subject);
  return { person: colleague, browser };
}
