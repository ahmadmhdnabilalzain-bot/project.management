/**
 * The reviewing consultant leaves while an item waits for it. Nobody else holds its step, so the
 * host must be able to give the item to another consultant and have it submitted again.
 */
import type { CloseoutItemDetail } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { type Person, seatsOn } from './support/seats.js';
import {
  BASE,
  call,
  cleanFile,
  ITEMS,
  ok,
  PROJECT,
  read,
  run,
  TENANT,
  useHandoverProject,
  who,
} from './support/handover-session.js';

useHandoverProject();

async function standIn(): Promise<Person> {
  const person = await seatsOn(run, TENANT).seat(PROJECT, {
    partyType: 'supervision_consultant',
    role: 'resident_engineer',
  });
  await run(
    `update project_member_roles set abac_conditions = '{"disciplines": "all", "locations": "all"}'
      where project_member_id = (select id from project_members where user_id = $1)`,
    [person.userId],
  );
  return person;
}

const submit = async (id: string): Promise<CloseoutItemDetail> =>
  ok(201, who.contractor, 'POST', `${ITEMS}/${id}/rounds`, {
    body: {
      priceFreeDeclared: true,
      drawingRevisionIds: [],
      attachmentIds: [await cleanFile(id, who.contractor)],
    },
  });

describe('an item whose reviewer leaves during the review', () => {
  it('is given to another consultant by the host, submitted again and decided', async () => {
    const { id } = await ok<CloseoutItemDetail>(201, who.contractor, 'POST', ITEMS, {
      body: {
        category: 'om_manual',
        titleEn: `Manual ${randomUUID()}`,
        providerOrgId: who.contractor.organisationId,
      },
    });
    await submit(id);
    const next = await standIn();
    await run(`update participants set status = 'removed' where id = $1`, [who.lead.participantId]);
    const stuck = await read(who.director, id);
    // The item says that nobody is appointed, not a company without a name.
    expect(stuck.reviewer).toBeNull();
    const move = { body: { reviewerOrgId: next.organisationId }, version: stuck.rowVersion };

    const refusedForProvider = await call(who.contractor, 'PATCH', `${ITEMS}/${id}`, move);
    const moved = await ok<CloseoutItemDetail>(200, who.director, 'PATCH', `${ITEMS}/${id}`, move);

    expect(refusedForProvider.statusCode).toBeGreaterThanOrEqual(400);
    expect(moved.status).toBe('draft');
    expect(moved.rounds.map((round) => round.outcome)).toEqual(['withdrawn']);

    await submit(id);
    const { review } = await read(next, id);
    const decided = await call(
      next,
      'POST',
      `${BASE}/workflow/steps/${review?.stepId ?? ''}/decisions`,
      { version: review?.rowVersion ?? 0, body: { outcome: 'approved' } },
    );
    expect(decided.statusCode, decided.body).toBe(200);
    expect((await read(who.director, id)).status).toBe('accepted');
  });
});
