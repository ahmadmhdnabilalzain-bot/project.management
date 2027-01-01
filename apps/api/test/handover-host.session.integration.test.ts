/** A consultant that hosts the installation does the host's tasks, through real sessions. */
import type { CloseoutItemDetail, HandoverSettings } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  BASE,
  call,
  ITEMS,
  ok,
  read,
  run,
  useHandoverProject,
  who,
} from './support/handover-session.js';

useHandoverProject('lead');

const change = (item: CloseoutItemDetail, body: object) =>
  call(who.lead, 'PATCH', `${ITEMS}/${item.id}`, { body, version: item.rowVersion });

describe('a consultant that hosts the installation', () => {
  it('saves the settings without the employer role', async () => {
    const url = `${BASE}/handover-settings`;
    const settings = await ok<HandoverSettings>(200, who.lead, 'GET', url);

    const saved = await call(who.lead, 'PUT', url, {
      body: { ...settings, rowVersion: undefined, reviewSlaDays: 7 },
    });

    expect(saved.statusCode, saved.body).toBe(200);
  });

  it('hands on the item of a provider that left, after rounds on it', async () => {
    const item = await ok<CloseoutItemDetail>(201, who.lead, 'POST', ITEMS, {
      body: {
        category: 'other',
        titleEn: 'Manual',
        providerOrgId: who.contractor.organisationId,
      },
    });
    await run(`update closeout_item set status = 'returned', current_round_no = 1 where id = $1`, [
      item.id,
    ]);
    const returned = await read(who.lead, item.id);
    await run(`update participants set status = 'removed' where id = $1`, [
      who.contractor.participantId,
    ]);

    const moved = await change(returned, { providerOrgId: who.rival.organisationId });

    expect(moved.statusCode, moved.body).toBe(200);
  });
});
