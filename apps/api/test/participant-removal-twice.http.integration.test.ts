/**
 * Two removals of one company's two appointments at once. Each reads the other as still live, so
 * without a second look under the lock neither would ask for the records or the open steps.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeAuthApps,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { remove, run, seated, useScene } from './support/participant-removal.js';
import {
  PROJECT_A1,
  provisionProjectStructureFixture,
  TENANT_A,
  type ProjectStructureFixture,
} from './support/project-structure-fixture.js';
import { delay } from './support/races.js';

let fixture: ProjectStructureFixture;
let app: StartedAuthApp;

beforeAll(async () => {
  fixture = await provisionProjectStructureFixture();
  // A pool of their own, so the two removals really run side by side.
  app = await startAuthApp({}, undefined, fixture.postgres.createAppDatabase(4));
  useScene({ fixture, app });
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.postgres.stop();
});

/** Resolves once `count` sessions wait on a lock, whichever one they reach first. */
async function waiting(count: number): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const { rows } = await fixture.postgres.adminPool.query<{ n: number }>(
      `select count(*)::int as n from pg_locks where not granted`,
    );
    if ((rows[0]?.n ?? 0) >= count) return;
    await delay(50);
  }
  throw new Error(`${count} sessions never waited on a lock.`);
}

describe('removing both appointments of one company at once', () => {
  it('ends one and refuses the other, which then sees the company as it is', async () => {
    const host = await seated('developer', 'project_director', true);
    const leaving = await seated('main_contractor', 'project_manager');
    const second = randomUUID();
    await run(
      `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status)
       values ($1, $2, $3, $4, 'enabling_contractor', 'active')`,
      [second, TENANT_A, PROJECT_A1, leaving.organisationId],
    );
    const holder = await fixture.postgres.adminPool.connect();
    await holder.query('begin');
    await holder.query(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [
      `pm.grants.project:${TENANT_A}:${PROJECT_A1}`,
    ]);
    const both = [leaving.participantId, second].map((id) =>
      remove(host.browser, id, { reason: 'Left.' }),
    );
    try {
      await waiting(2);
    } finally {
      await holder.query('commit');
      holder.release();
    }

    const answers = await Promise.all(both);

    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 409]);
    const refused = answers.find((answer) => answer.statusCode === 409);
    expect(refused?.body).toContain('changed while it was being removed');
  });
});
