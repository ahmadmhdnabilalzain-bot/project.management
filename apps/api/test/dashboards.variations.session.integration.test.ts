/**
 * W15, variations, through real sessions: the parties the card is for, what each is shown of a
 * draft and of an amount, and the consultant and the other contractor who are not offered it.
 */
import type { VariationsWidget, WidgetData } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import type { Person } from './support/seats.js';
import {
  AMOUNT,
  BASE,
  call,
  draft,
  run,
  submitted,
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
  it('lists what was submitted, with no amount, and no draft even to its own company', async () => {
    const sent = await submitted();
    const kept = await draft();

    for (const person of [who.director, who.costConsultant, who.manager]) {
      expect(await ids(person)).toEqual([sent.id]);
      expect(await ids(person)).not.toContain(kept.id);
    }
    expect((await card(who.director)).items[0]).toMatchObject({ hasCost: true });
  });

  it('is not offered to a consultant or to another contractor', async () => {
    expect((await answer(who.certifier)).statusCode).toBe(404);
    expect((await answer(who.rival)).statusCode).toBe(404);
  });

  it('puts what waits for the owner first and the decided last', async () => {
    const waiting = await submitted({ titleEn: 'Waits' });
    const decided = await submitted({ titleEn: 'Decided' });
    const open = await submitted({ titleEn: 'Open' });
    await run(`alter table variations disable trigger user`);
    await run(`update variations set status = 'awaiting_owner' where id = $1`, [waiting.id]);
    await run(`update variations set status = 'rejected' where id = $1`, [decided.id]);
    await run(`alter table variations enable trigger user`);

    const listed = await ids(who.director);

    expect(listed[0]).toBe(waiting.id);
    expect(listed[1]).toBe(open.id);
    expect(listed.at(-1)).toBe(decided.id);
    expect((await card(who.director)).hasMore).toBe(false);
  });

  it('holds five and says that there are more', async () => {
    await submitted();
    await submitted();

    const shown = await card(who.director);

    expect(shown.items).toHaveLength(5);
    expect(shown.hasMore).toBe(true);
  });
});
