/** The people and requests of the participant-removal tests: real seats, real sign-in. */
import { randomUUID } from 'node:crypto';
import { Browser, ORIGIN, type StartedAuthApp } from './auth-session-harness.js';
import { PROJECT_A1, TENANT_A, type ProjectStructureFixture } from './project-structure-fixture.js';
import { seatsOn } from './seats.js';

export interface Scene {
  readonly fixture: ProjectStructureFixture;
  readonly app: StartedAuthApp;
}

let scene: Scene;

/** Call once per file, before any other helper. */
export const useScene = (next: Scene): void => {
  scene = next;
};

export const run = (text: string, values: unknown[] = []) => scene.fixture.adminExec(text, values);

/** A signed-in person whose company takes part as `partyType` with one role. */
export async function seated(partyType: string, role: string, isHost = false) {
  const people = seatsOn(run, TENANT_A);
  const person = await people.seat(PROJECT_A1);
  // The host mark is set when a participation is made, so the seat is made again.
  const participantId = randomUUID();
  await run(
    `delete from project_member_roles`.concat(
      ` where project_member_id in (select id from project_members where participant_id = $1)`,
    ),
    [person.participantId],
  );
  await run(`delete from project_members where participant_id = $1`, [person.participantId]);
  await run(`delete from participants where id = $1`, [person.participantId]);
  await run(`update organisations set party_types = $2 where id = $1`, [
    person.organisationId,
    [partyType],
  ]);
  await run(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status, is_host)
     values ($1, $2, $3, $4, $5, 'active', $6)`,
    [participantId, TENANT_A, PROJECT_A1, person.organisationId, partyType, isHost],
  );
  const memberId = randomUUID();
  await run(
    `insert into project_members (id, tenant_id, project_id, user_id, participant_id)
     values ($1, $2, $3, $4, $5)`,
    [memberId, TENANT_A, PROJECT_A1, person.userId, participantId],
  );
  await run(
    `insert into project_member_roles (tenant_id, project_member_id, role_key) values ($1, $2, $3)`,
    [TENANT_A, memberId, role],
  );
  const browser = new Browser(scene.app);
  await browser.signIn(person.subject);
  return { ...person, participantId, browser };
}

export const removalUrl = (participantId: string) =>
  `/api/v1/projects/${PROJECT_A1}/participants/${participantId}/removal`;

export const remove = (
  browser: Browser,
  participantId: string,
  payload: object,
  key = randomUUID(),
) =>
  browser.request(
    'POST',
    removalUrl(participantId),
    { 'x-pm-csrf': '1', origin: ORIGIN, 'idempotency-key': `"${key}"` },
    undefined,
    payload,
  );

/** Another signed-in person of a seated company, with a role of their own on the same seat. */
export async function seatedInCompanyOf(
  colleague: { readonly organisationId: string; readonly participantId: string },
  role: string,
) {
  const person = await seated('developer', role);
  const { userId } = person;
  await run(
    `delete from project_member_roles where project_member_id in
       (select id from project_members where user_id = $1)`,
    [userId],
  );
  await run(`delete from project_members where user_id = $1`, [userId]);
  await run(`delete from memberships where user_id = $1`, [userId]);
  await run(`insert into memberships (tenant_id, user_id, organisation_id) values ($1, $2, $3)`, [
    TENANT_A,
    userId,
    colleague.organisationId,
  ]);
  const memberId = randomUUID();
  await run(
    `insert into project_members (id, tenant_id, project_id, user_id, participant_id)
     values ($1, $2, $3, $4, $5)`,
    [memberId, TENANT_A, PROJECT_A1, userId, colleague.participantId],
  );
  await run(
    `insert into project_member_roles (tenant_id, project_member_id, role_key) values ($1, $2, $3)`,
    [TENANT_A, memberId, role],
  );
  const browser = new Browser(scene.app);
  await browser.signIn(person.subject);
  const { organisationId, participantId } = colleague;
  return { ...person, organisationId, participantId, browser };
}
