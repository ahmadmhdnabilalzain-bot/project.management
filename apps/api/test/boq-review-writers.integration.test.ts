/**
 * Who still writes a bill's review (P-BOQ2): a suspended company reads and writes nothing new, and
 * an item never leaves the revision it was sent in.
 */
import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BILL,
  CONTRACT,
  ITEM,
  PROJECT,
  REVISION,
  startBoqReviewWorld,
  TENANT,
} from './support/boq-review-world.js';
import type { Person } from './support/seats.js';

let world: Awaited<ReturnType<typeof startBoqReviewWorld>>;

beforeAll(async () => {
  world = await startBoqReviewWorld();
}, 180_000);

afterAll(async () => {
  await world.stop();
});

const refusal = async (attempt: Promise<unknown>): Promise<string> => {
  const error = await attempt.then(
    () => null,
    (caught: unknown) => caught as Error,
  );
  expect(error, 'the statement was accepted').not.toBeNull();
  return `${error?.message ?? ''} ${(error?.cause as Error | undefined)?.message ?? ''}`;
};

const priceComment = (person: Person): SQL => sql`insert into boq_review_price_comment
  (id, tenant_id, project_id, bill_id, revision_id, contract_id, body, raised_by_org_id, raised_by)
  values (${randomUUID()}, ${TENANT}, ${PROJECT}, ${BILL}, ${REVISION}, ${CONTRACT}, 'High',
          ${person.organisationId}, ${person.userId})`;

const status = (person: Person, value: 'active' | 'suspended') =>
  world.admin(`update participants set status = $2 where id = $1`, [person.participantId, value]);

describe('a suspended company', () => {
  it('raises no comment on a price and answers none', async () => {
    const { owner, employer } = world.who;
    await world.as(employer, priceComment(employer));

    await status(employer, 'suspended');
    expect(await refusal(world.as(employer, priceComment(employer)))).toContain(
      'row-level security',
    );
    await status(employer, 'active');

    await status(owner, 'suspended');
    const answer = sql`update boq_review_price_comment set status = 'answered', answer = 'No',
      answered_by = ${owner.userId}, answered_at = now() returning id`;
    expect(await refusal(world.as(owner, answer))).toContain('row-level security');
    await status(owner, 'active');
    expect(await world.as(owner, answer)).toHaveLength(1);
  });
});

describe('the review of a revision', () => {
  it('is not swapped while the status stays as it is, even by the database owner', async () => {
    await expect(
      world.admin(`update boq_revision set workflow_instance_id = $1 where id = $2`, [
        randomUUID(),
        REVISION,
      ]),
    ).rejects.toThrow('the review of a revision does not change');
  });
});

describe('an item of a revision that was sent', () => {
  it('is not moved into a draft, even by the database owner', async () => {
    const draft = randomUUID();
    await world.as(
      world.who.owner,
      sql`update boq_revision set status = 'submitted' where id = ${REVISION}`,
    );
    await world.admin(
      `insert into boq_revision (id, tenant_id, project_id, bill_id, revision_no)
       values ($1, $2, $3, $4, 2)`,
      [draft, TENANT, PROJECT, BILL],
    );
    await expect(
      world.admin(`update boq_item set revision_id = $1 where id = $2`, [draft, ITEM]),
    ).rejects.toThrow('stays in its revision');
  });
});
