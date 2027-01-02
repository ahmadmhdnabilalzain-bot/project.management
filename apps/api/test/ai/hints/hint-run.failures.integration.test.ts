/** Two requests at once, and a run whose job is given up: neither leaves a run or money behind. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  ask,
  deliver,
  draft,
  fixture,
  run,
  startHintWorld,
  stopHintWorld,
  storage,
  switchOn,
  who,
} from './hint-run.fixture.js';

beforeAll(async () => {
  await startHintWorld();
  await switchOn();
});
afterAll(stopHintWorld);

const newDraft = () => draft(who('consultant').organisationId);

const runsOf = async (revisionId: string) =>
  (
    await run(
      `select id, status, unavailable_reason as reason from ai_hint_runs
        where submittal_revision_id = $1 order by created_at`,
      [revisionId],
    )
  ).rows as { id: string; status: string; reason: string | null }[];

const one = async (query: string): Promise<number> => {
  const { rows } = await run(query);
  return Number((rows as { total: string }[])[0]?.total);
};
const reserved = () =>
  one(
    `select coalesce(sum(reserved_micro_usd), 0) as total from ai_budget_periods
      where feature = 'hints'`,
  );
const allowanceTaken = () =>
  one(`select coalesce(sum(runs), 0) as total from ai_hint_rate_windows`);

const askOnce = async (revisionId: string) => {
  const response = await ask('contractor', revisionId);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<{ data: { id: string }[] }>().data.map((row) => row.id);
};

/**
 * Starts both requests while the allowance is locked, so each has found no run in progress
 * before either can make one.
 */
async function atTheSameTime<T>(request: () => Promise<T>): Promise<[T, T]> {
  const lock = await fixture.adminPool.connect();
  try {
    await lock.query('begin');
    await lock.query('lock table ai_hint_rate_windows in share mode');
    const both = Promise.all([request(), request()]);
    await vi.waitFor(
      async () => {
        const { rows } = await run(
          `select count(*)::int as waiting from pg_locks
            where not granted and relation = 'ai_hint_rate_windows'::regclass`,
        );
        expect(rows).toEqual([{ waiting: 2 }]);
      },
      { timeout: 10_000 },
    );
    await lock.query('commit');
    return await both;
  } finally {
    lock.release();
  }
}

describe('two requests at the same time', () => {
  it('both answer with the one run, which takes one place of the allowance', async () => {
    const revisionId = await newDraft();
    const [money, places] = [await reserved(), await allowanceTaken()];

    const [first, second] = await atTheSameTime(() => askOnce(revisionId));

    expect(first).toEqual(second);
    expect(await runsOf(revisionId)).toHaveLength(1);
    expect((await allowanceTaken()) - places).toBe(1);
    const held = (await reserved()) - money;
    await askOnce(await newDraft());
    expect((await reserved()) - money - held).toBe(held);
  });
});

describe('a run whose job is given up', () => {
  const failing = async (answer: () => Promise<Uint8Array>, attempt: number) => {
    const revisionId = await newDraft();
    const money = await reserved();
    const [runId = ''] = await askOnce(revisionId);
    const read = vi.spyOn(storage, 'readBytes').mockImplementation(answer);
    await expect(deliver(runId, attempt)).rejects.toThrow();
    read.mockRestore();
    return { revisionId, runId, money };
  };
  const down = () => Promise.reject(new Error('The store is down.'));

  it('keeps running while another attempt is left', async () => {
    const { revisionId } = await failing(down, 1);

    expect(await runsOf(revisionId)).toMatchObject([{ status: 'running' }]);
  });

  it.each([
    ['after the last attempt', down, 8],
    ['at once when trying again cannot help', () => Promise.resolve(new Uint8Array([1])), 1],
  ])('ends as unavailable %s, and can be asked for again', async (_label, answer, attempt) => {
    const { revisionId, runId, money } = await failing(answer, attempt);

    expect(await runsOf(revisionId)).toMatchObject([
      { id: runId, status: 'unavailable', reason: 'provider_error' },
    ]);
    expect(await reserved()).toBe(money);
    const [again = ''] = await askOnce(revisionId);
    expect(again).not.toBe(runId);
  });
});
