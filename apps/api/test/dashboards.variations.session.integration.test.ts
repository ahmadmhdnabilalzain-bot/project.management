/**
 * W15, variations, through real sessions: the parties the card is for, what each is shown of a
 * draft and of an amount, and the consultant and the other contractor who are not offered it.
 */
import type { VariationsWidget, WidgetData } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { type Person, seatsOn } from './support/seats.js';
import {
  AMOUNT,
  BASE,
  call,
  command,
  company,
  draft,
  PROJECT,
  run,
  submitted,
  TENANT,
  who,
  useVariationWorld,
} from './support/variation-session.js';

useVariationWorld();

const answer = (person: Person) => call(person, 'GET', `${BASE}/widgets/W15/data`);

async function card(person: Person): Promise<VariationsWidget> {
  const response = await answer(person);
  expect(response.statusCode, response.body).toBe(200);
  expect(response.body).not.toContain(String(AMOUNT));
  const data = response.json<WidgetData>();
  expect(data).toMatchObject({ widgetId: 'W15', widgetVersion: 2, status: 'ready' });
  if (data.status !== 'ready') throw new Error('W15 is not ready');
  return data.data as unknown as VariationsWidget;
}

const ids = async (person: Person) => (await card(person)).items.map((item) => item.variationId);

describe('the variations widget', () => {
  it('lists what was submitted, with no amount, and no draft and nothing withdrawn', async () => {
    const sent = await submitted();
    const kept = await draft();
    // Submitted first, so that everyone who reads the register is shown it and only the card's own
    // filter keeps it off.
    const withdrawn = await submitted();
    const answer = await command(who.surveyor, withdrawn.id, 'withdraw', {
      reason: 'Raised twice.',
    });
    expect(answer.statusCode, answer.body).toBe(200);

    for (const person of [who.director, who.costConsultant, who.manager]) {
      const listed = await ids(person);
      expect(listed).toContain(sent.id);
      expect(listed).not.toContain(kept.id);
      expect(listed).not.toContain(withdrawn.id);
    }
    expect((await card(who.director)).items[0]).toMatchObject({ hasCost: true });
  });

  it('is not offered to a consultant or to another contractor', async () => {
    expect((await answer(who.certifier)).statusCode).toBe(404);
    expect((await answer(who.rival)).statusCode).toBe(404);
  });

  it('shows a second main contractor nothing of a contract it is not on', async () => {
    const sent = await submitted();
    const second = await seatsOn(run, TENANT).seat(PROJECT);
    await company(second, 'main_contractor', 'project_manager', 'Granite');

    // The card is theirs, and what it counts is what their register shows: nothing, and no
    // "more" either, which would say that there is something.
    expect(await card(second)).toEqual({ items: [], hasMore: false });
    expect(await ids(who.manager)).toContain(sent.id);
  });

  it('puts what waits for the owner first and the decided behind the open', async () => {
    const waiting = await submitted({ titleEn: 'Waits' });
    const open = await submitted({ titleEn: 'Open' });
    // The newest of the three, so that the newest-first order alone would put it at the top.
    const decided = await submitted({ titleEn: 'Decided' });
    await run(`alter table variations disable trigger user`);
    await run(`update variations set status = 'awaiting_owner' where id = $1`, [waiting.id]);
    await run(`update variations set status = 'rejected' where id = $1`, [decided.id]);
    await run(`alter table variations enable trigger user`);

    const listed = await ids(who.director);

    expect(listed.slice(0, 2)).toEqual([waiting.id, open.id]);
    // Put away again, so that no later test finds one waiting for the owner.
    await run(`alter table variations disable trigger user`);
    await run(`update variations set status = 'rejected' where id = $1`, [waiting.id]);
    await run(`alter table variations enable trigger user`);
  });

  it('holds five and says that there are more', async () => {
    for (let count = 0; count < 6; count += 1) await submitted();

    const shown = await card(who.director);

    expect(shown.items).toHaveLength(5);
    expect(shown.hasMore).toBe(true);
  });
});
