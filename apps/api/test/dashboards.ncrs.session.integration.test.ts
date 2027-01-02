/**
 * W08, non-conformance reports, through real sessions: each party's figures are those of the reports
 * its own register lists, and a company outside a report never counts it.
 */
import type { NcrList, WidgetData } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  act,
  closeStage,
  contractorQa,
  developer,
  draft,
  get,
  issued,
  manager,
  ok,
  openStage,
  proposed,
  rectified,
  resident,
  rival,
  run,
} from './support/ncr-stage.js';
import type { Person } from './support/seats.js';

const OPEN = ['issued', 'acknowledged', 'rca_proposed', 'accepted', 'rectified', 're_inspection'];

async function card(person: Person) {
  const answer = await ok(get(person, '/widgets/W08/data'));
  const data = answer.json() as WidgetData;
  expect(data).toMatchObject({ widgetId: 'W08', widgetVersion: 2, status: 'ready' });
  if (data.status !== 'ready') throw new Error('W08 is not ready');
  return data.data as unknown as {
    value: number;
    figures: { key: string; value: number }[];
  };
}

const figure = async (person: Person, key: string) =>
  (await card(person)).figures.find((one) => one.key === key)?.value;

const listedBy = async (person: Person) =>
  (await get(person, '/ncrs?limit=100')).json<NcrList>().items;

beforeAll(async () => {
  await openStage();
  await draft(contractorQa);
  await issued({ severity: 'critical' });
  await proposed();
  await rectified();
  const withdrawn = await issued();
  await ok(act(resident, withdrawn, 'void', { reason: 'Raised twice.' }));
});
afterAll(closeStage);

describe('the non-conformance widget', () => {
  it.each([
    ['the consultant that issues', () => resident],
    ['the contractor that answers', () => manager],
    ['the client', () => developer],
    ['another contractor', () => rival],
  ])('counts for %s what its register lists', async (_label, who) => {
    const reports = await listedBy(who());
    const count = (...wanted: string[]) =>
      reports.filter((one) => wanted.includes(one.status)).length;

    const shown = await card(who());

    expect(shown.value).toBe(count(...OPEN));
    expect(await figure(who(), 'toAnswer')).toBe(count('issued', 'acknowledged'));
    expect(await figure(who(), 'toAccept')).toBe(count('rca_proposed'));
    expect(await figure(who(), 'toClose')).toBe(count('rectified', 're_inspection'));
  });

  it('has each stage to count, and nothing for another contractor', async () => {
    expect((await card(resident)).value).toBe(3);
    expect(await figure(resident, 'critical')).toBe(1);
    expect((await card(rival)).value).toBe(0);
  });

  it('calls an answer late once its date has passed, and only while it is awaited', async () => {
    expect(await figure(manager, 'answerLate')).toBe(0);
    await run(
      `update ncrs set due_at = now() - interval '1 day' where status in ('issued', 'rca_proposed')`,
      [],
    );

    expect(await figure(manager, 'answerLate')).toBe(1);
  });
});
