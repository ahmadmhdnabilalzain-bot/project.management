/**
 * What the worker checks again before it runs, what a failure and a retry leave behind, what the
 * readers stop seeing, and a budget that ends part way through the files of one request.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuditWriter } from '../../../src/platform/audit/audit-writer.js';
import type * as FakeReview from '../../../src/modules/hints/review/fake-review.adapter.js';
import { RecordGrantService } from '../../../src/platform/grants/record-grant.service.js';
import {
  as,
  ask,
  base,
  deliver,
  draft,
  get,
  headers,
  run,
  silent,
  startHintWorld,
  stopHintWorld,
  switchOn,
  who,
} from './hint-run.fixture.js';

const model = vi.hoisted(() => ({ fault: undefined as Error | undefined }));
vi.mock('../../../src/modules/hints/review/fake-review.adapter.js', async (load) => {
  const real = await load<typeof FakeReview>();
  return {
    ...real,
    createFakeReviewAdapter: () => {
      const adapter = real.createFakeReviewAdapter();
      return {
        ...adapter,
        reviewHints: (input: Parameters<typeof adapter.reviewHints>[0]) =>
          model.fault ? Promise.reject(model.fault) : adapter.reviewHints(input),
      };
    },
  };
});

beforeAll(async () => {
  await startHintWorld();
  await switchOn();
});
afterAll(stopHintWorld);
afterEach(() => {
  model.fault = undefined;
  vi.restoreAllMocks();
});

const newDraft = (files = 1) => draft(who('consultant').organisationId, files);

interface Run {
  readonly id: string;
  readonly attachmentId: string;
  readonly status: string;
  readonly unavailableReason: string | null;
}

const askRuns = async (revisionId: string): Promise<Run[]> => {
  const response = await ask('contractor', revisionId);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<{ data: Run[] }>().data;
};
const askOne = async (revisionId: string): Promise<string> =>
  (await askRuns(revisionId))[0]?.id ?? '';

const runRow = async (id: string) =>
  (await get('contractor', `${base}/ai-hint-runs/${id}`)).json<Run & { hintCount: number }>();

const count = async (query: string, values: unknown[] = []): Promise<number> => {
  const { rows } = await run(query, values);
  return Number((rows as { total: string }[])[0]?.total);
};
const money = (column: 'reserved_micro_usd' | 'limit_micro_usd') =>
  count(
    `select coalesce(sum(${column}), 0) as total from ai_budget_periods where feature = 'hints'`,
  );
const allowance = () => count('select coalesce(sum(runs), 0) as total from ai_hint_rate_windows');

const switchProject = async (enabled: boolean) => {
  const url = `${base}/ai-settings/hints`;
  const now = (await get('administrator', url)).json<{ rowVersion: number }>();
  const response = await (
    await as('administrator')
  ).request('PUT', url, { ...headers, 'if-match': `"${now.rowVersion}"` }, undefined, {
    enabled,
    guestTermsConfirmed: true,
  });
  expect(response.statusCode, response.body).toBe(200);
};

describe('what the worker checks again', () => {
  it('reviews nothing when the revision was sent while the run waited', async () => {
    const revisionId = await newDraft();
    const id = await askOne(revisionId);
    await run(`update submittal_revisions set state = 'submitted' where id = $1`, [revisionId]);

    await deliver(id);

    await expect(runRow(id)).resolves.toMatchObject({
      status: 'unavailable',
      unavailableReason: 'policy',
      hintCount: 0,
    });
  });

  it('reviews nothing when hints were turned off while the run waited', async () => {
    const id = await askOne(await newDraft());
    await switchProject(false);

    await deliver(id);

    const { rows } = await run(
      'select status, unavailable_reason from ai_hint_runs where id = $1',
      [id],
    );
    expect(rows).toEqual([{ status: 'unavailable', unavailable_reason: 'disabled' }]);
    await switchProject(true);
  });
});

describe('a hint past its date', () => {
  it('is neither listed nor read', async () => {
    const revisionId = await newDraft();
    const id = await askOne(revisionId);
    await deliver(id);
    const list = `${base}/ai-hints?submittalRevisionId=${revisionId}`;
    const shown = (await get('contractor', list)).json<{ data: { id: string }[] }>().data;
    expect(shown).toHaveLength(1);

    await run(`update ai_hints set expires_at = now() - interval '1 minute' where run_id = $1`, [
      id,
    ]);

    expect((await get('contractor', list)).json()).toEqual({ data: [] });
    const single = await get('contractor', `${base}/ai-hints/${shown[0]?.id ?? ''}`);
    expect(single.statusCode, single.body).toBe(404);
  });
});

describe('a call to the model that fails', () => {
  it('is logged by class and code with the run, never with what it said', async () => {
    const id = await askOne(await newDraft());
    model.fault = Object.assign(new TypeError('the drawing says 900 mm'), { code: 'ECONNRESET' });
    const warn = vi.fn();

    await deliver(id, 1, { ...silent, warn });

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: id, errorClass: 'TypeError', errorCode: 'ECONNRESET' }),
      'Hint review call failed',
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain('900 mm');
  });
});

describe('a retry after the money was booked', () => {
  const failTheRecordOnce = () =>
    vi
      .spyOn(RecordGrantService.prototype, 'grant')
      .mockRejectedValueOnce(new Error('The database is down.'));

  it('finishes the run when the first attempt had paid for its answer', async () => {
    const id = await askOne(await newDraft());
    failTheRecordOnce();
    await expect(deliver(id)).rejects.toThrow();

    await deliver(id, 2);

    await expect(runRow(id)).resolves.toMatchObject({ status: 'completed', hintCount: 1 });
  });

  it('does not say the budget ran out when the failed attempt gave the money back', async () => {
    const id = await askOne(await newDraft());
    model.fault = new Error('Refused.');
    // The method itself, kept from before the spy replaces it.
    const real: (
      this: AuditWriter,
      ...args: Parameters<AuditWriter['record']>
    ) => ReturnType<AuditWriter['record']> = Reflect.get(AuditWriter.prototype, 'record');
    let failed = false;
    vi.spyOn(AuditWriter.prototype, 'record').mockImplementation(function (
      this: AuditWriter,
      ...args: Parameters<AuditWriter['record']>
    ) {
      if (failed || args[1].action !== 'ai_review_hints.unavailable') return real.apply(this, args);
      failed = true;
      return Promise.reject(new Error('The database is down.'));
    });
    await expect(deliver(id)).rejects.toThrow();

    await deliver(id, 2);

    await expect(runRow(id)).resolves.toMatchObject({
      status: 'unavailable',
      unavailableReason: 'provider_error',
    });
  });
});

describe('a budget that ends part way through the files of one request', () => {
  /** Leaves room for one run of the two small files, then restores the limit. */
  const withRoomForOne = async <T>(work: () => Promise<T>): Promise<T> => {
    const limit = await money('limit_micro_usd');
    const leave = (await money('reserved_micro_usd')) + 30_000;
    await run(
      `update ai_budget_periods set limit_micro_usd = $1 + spent_micro_usd
        where feature = 'hints'`,
      [leave],
    );
    try {
      return await work();
    } finally {
      await run(`update ai_budget_periods set limit_micro_usd = $1 where feature = 'hints'`, [
        limit,
      ]);
    }
  };

  it('names the file that was queued and the one that was not, and counts only the first', async () => {
    const revisionId = await newDraft(2);
    const before = await allowance();

    const runs = await withRoomForOne(() => askRuns(revisionId));

    expect(runs.map((row) => [row.status, row.unavailableReason])).toEqual([
      ['queued', null],
      ['unavailable', 'budget'],
    ]);
    expect(new Set(runs.map((row) => row.attachmentId)).size).toBe(2);
    expect((await allowance()) - before).toBe(1);
    const events = await count(
      `select count(*) as total from outbox_event where aggregate_id = $1`,
      [runs[1]?.id],
    );
    expect(events).toBe(0);
  });

  it('is refused whole, and counts nothing, when not even one file fits', async () => {
    const revisionId = await newDraft(2);
    await deliver(await askOne(await newDraft()));
    const limit = await money('limit_micro_usd');
    await run(`update ai_budget_periods set limit_micro_usd = reserved_micro_usd
      + spent_micro_usd where feature = 'hints'`);
    const before = await allowance();

    const response = await ask('contractor', revisionId);

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'AI_HINT_BUDGET_EXHAUSTED' });
    expect(await allowance()).toBe(before);
    await run(`update ai_budget_periods set limit_micro_usd = $1 where feature = 'hints'`, [limit]);
  });
});
