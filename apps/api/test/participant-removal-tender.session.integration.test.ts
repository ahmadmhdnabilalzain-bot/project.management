/**
 * A company that is on a tender can still be removed, and the others on the tender go on reading
 * it. The tender is no record of the hand-over: it stays as it is.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser, closeAuthApps } from './support/auth-session-harness.js';
import { seatsOn } from './support/seats.js';
import {
  draft,
  ownerTender,
  PROJECT,
  provisionTenderWorld,
  TENANT,
  tendersUrl,
  type TenderWorld,
  writeHeaders,
} from './support/tender-world.js';

let world: TenderWorld;

beforeAll(async () => {
  world = await provisionTenderWorld('design');
});

afterAll(async () => {
  await closeAuthApps();
  await world.stop();
});

describe('removing a company that runs a tender', () => {
  it('goes through, and the employer still reads the tender', async () => {
    const { consultant, developer } = world.members;
    const made = await draft(consultant, ownerTender(developer.participantId));
    expect(made.statusCode, made.body).toBe(201);
    const { id } = made.json<{ id: string }>();
    // The host mark is set when a participant is created; the database never moves it afterwards.
    await world.run(
      `do $$ begin
         set local session_replication_role = replica;
         update participants set is_host = true where id = '${developer.participantId}';
       end $$`,
    );
    const director = await seatsOn((text, values) => world.run(text, values), TENANT).colleague(
      PROJECT,
      developer,
      'project_director',
    );
    const browser = new Browser(world.app);
    await browser.signIn(director.subject);

    const removed = await browser.request(
      'POST',
      `/api/v1/projects/${PROJECT}/participants/${consultant.participantId}/removal`,
      writeHeaders({ 'idempotency-key': `"${randomUUID()}"` }),
      undefined,
      { reason: 'Left the project.', handOverTo: developer.organisationId },
    );

    expect(removed.statusCode, removed.body).toBe(200);
    const read = await developer.browser.request('GET', `${tendersUrl()}/${id}`);
    expect(read.statusCode, read.body).toBe(200);
    const theirs = await consultant.browser.request('GET', `${tendersUrl()}/${id}`);
    expect([403, 404]).toContain(theirs.statusCode);
  });
});
