/**
 * An item that was waiting when the review was added (`M15-2a`): its round carries no approval.
 * It must still be readable, and the next submission must start a review of its own.
 */
import { randomUUID } from 'node:crypto';
import type { CloseoutItemDetail } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { NO_REVIEW_INSTANCE } from '../src/modules/handover/persistence/schema.js';
import {
  cleanFile,
  ITEMS,
  ok,
  read,
  run,
  useHandoverProject,
  who,
} from './support/handover-session.js';

useHandoverProject();

/** Writes the item's first round as the upgrade leaves it: withdrawn, and never reviewed. */
async function upgradedRound(itemId: string): Promise<void> {
  await run(
    `insert into closeout_item_round (id, tenant_id, project_id, item_id, round_no,
       submitted_by, submitted_org_id, submitted_at, price_free_declared, manifest_sha256,
       review_instance_id, review_cycle, outcome, decided_at)
     select $1, tenant_id, project_id, id, 1, created_by, owner_org_id, now(), true,
            repeat('a', 64), $3, 0, 'withdrawn', now()
       from closeout_item where id = $2`,
    [randomUUID(), itemId, NO_REVIEW_INSTANCE],
  );
  await run(`update closeout_item set current_round_no = 1 where id = $1`, [itemId]);
}

describe('a close-out item that was waiting at the upgrade', () => {
  it('is read by the consultant and submitted again by its provider', async () => {
    const { id } = await ok<CloseoutItemDetail>(201, who.contractor, 'POST', ITEMS, {
      body: {
        category: 'om_manual',
        titleEn: 'Pump manual',
        titleAr: null,
        systemLabel: null,
        disciplineCode: null,
        providerOrgId: who.contractor.organisationId,
        namedOrgId: null,
        reviewerOrgId: null,
        dueOn: null,
      },
    });
    await upgradedRound(id);

    const seen = await read(who.lead, id);
    expect(seen.review).toBeNull();
    expect(seen.rounds).toMatchObject([{ roundNo: 1, outcome: 'withdrawn', comment: null }]);

    const again = await ok<CloseoutItemDetail>(
      201,
      who.contractor,
      'POST',
      `${ITEMS}/${id}/rounds`,
      {
        body: {
          priceFreeDeclared: true,
          drawingRevisionIds: [],
          attachmentIds: [await cleanFile(id, who.contractor)],
        },
      },
    );

    expect(again.status).toBe('in_review');
    expect((await read(who.lead, id)).review).not.toBeNull();
    const { rows } = await run<{ review_instance_id: string; review_cycle: number }>(
      `select review_instance_id, review_cycle from closeout_item_round
        where item_id = $1 and round_no = 2`,
      [id],
    );
    expect(rows[0]?.review_cycle).toBe(1);
    expect(rows[0]?.review_instance_id).not.toBe(NO_REVIEW_INSTANCE);
  });
});
