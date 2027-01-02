/**
 * The register of transmittals as a file, by the companies of the story: a file holds what the
 * person's register shows.
 */
import type { ExportJob, TransmittalList } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectStorage } from '../../src/platform/storage/index.js';
import {
  call,
  decided,
  fixture,
  run,
  sentForReview,
  startStoryWith,
  stopStory,
  userOf,
  type Person,
} from '../document-control/submittal-story.fixture.js';
import { exportWorker } from '../support/export-worker.js';
import { rowsOf } from '../support/workbook.js';

const worker = exportWorker((text, values) => fixture.postgres.adminPool.query(text, values));

const ask = (who: Person, body: object = {}) =>
  call(who, 'POST', '/exports', {
    body: { dataset: 'transmittals', format: 'xlsx', locale: 'en', ...body },
  });

async function exported(who: Person, body: object = {}): Promise<string[][]> {
  const response = await ask(who, body);
  expect(response.statusCode, response.body).toBe(202);
  const { id } = response.json<ExportJob>();
  await worker.run(fixture.database, id);
  const job = (await call(who, 'GET', `/exports/${id}`)).json<ExportJob>();
  expect(job).toMatchObject({ status: 'succeeded', failureCode: null });
  return (await rowsOf(worker.file(job.id))).slice(1);
}

const onScreen = async (who: Person, query = ''): Promise<string[]> => {
  const response = await call(who, 'GET', `/transmittals?limit=100${query}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<TransmittalList>().data.map((row) => row.ref ?? '');
};

beforeAll(async () => {
  await startStoryWith((builder) => {
    builder.overrideProvider(ObjectStorage).useValue(worker.storage);
  });
  const id = await sentForReview();
  await decided('checker', id, { outcome: 'approved' });
}, 240_000);
afterAll(stopStory);

describe('the register of transmittals as a spreadsheet', () => {
  it.each(['engineer', 'resident', 'developer', 'stranger'] as const)(
    'holds for the %s exactly what their register shows',
    async (who) => {
      const refs = (await exported(who)).map((row) => row[0]);

      expect(refs).toEqual(await onScreen(who));
    },
  );

  it('names who it is between and how many have acknowledged', async () => {
    const rows = await exported('resident');

    expect(rows).toHaveLength(1);
    expect(rows[0]?.slice(2, 5)).toEqual(['For approval', 'Contractor', 'Consultant']);
    expect(rows[0]?.[6]).toBe('0 of 1');
  });

  it('takes the filters of the register, and no others', async () => {
    expect(await exported('resident', { filters: { 'filter[origin]': 'manual' } })).toEqual([]);
    expect((await ask('resident', { filters: { other: 'x' } })).statusCode).toBe(422);
  });

  it('is written in Arabic when asked', async () => {
    const [row] = await exported('resident', { locale: 'ar' });

    expect(row?.[2]).toBe('للاعتماد');
    expect(row?.[6]).toBe('0 من 1');
  });
});

/** Last: it changes a role. */
describe('a person whose role does not see transmittals', () => {
  it('is refused the export, as the register refuses them', async () => {
    await run(
      `update project_member_roles set role_key = 'certifier'
        where project_member_id in (select id from project_members where user_id = $1)`,
      [userOf('manager')],
    );

    const screen = await call('manager', 'GET', '/transmittals');
    const file = await ask('manager');
    // The screen hides a register the person has no right to; the export refuses, as the RFI one does.
    expect([screen.statusCode, file.statusCode], `${screen.body} ${file.body}`).toEqual([404, 403]);
  });
});
