/**
 * A run of the AI hints from request to reading, with real sessions and the real consumer: the
 * company that asked reads its hints, and no other company can learn that they exist.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ask,
  base,
  database,
  deliver,
  draft,
  get,
  PROJECT,
  run,
  startHintWorld,
  stopHintWorld,
  switchOn,
  TENANT,
  who,
} from './hint-run.fixture.js';

beforeAll(startHintWorld);
afterAll(stopHintWorld);

describe('a run of the hints, through real sessions', () => {
  let revisionId: string;
  let runId: string;
  let hintId: string;

  it('is not there while the hints are off', async () => {
    revisionId = await draft(who('consultant').organisationId);

    const response = await ask('contractor', revisionId);

    expect(response.statusCode, response.body).toBe(404);
  });

  it('is queued for the company whose draft it is, once only', async () => {
    await switchOn();

    const response = await ask('contractor', revisionId);
    expect(response.statusCode, response.body).toBe(200);
    const [first] = response.json<{ data: { id: string; status: string }[] }>().data;
    expect(first).toMatchObject({ status: 'queued' });
    runId = first?.id ?? '';

    const again = await ask('contractor', revisionId);
    expect(again.json<{ data: { id: string }[] }>().data.map((row) => row.id)).toEqual([runId]);
  });

  it('is refused to a reviewer with no open step, and to a company with no grant', async () => {
    const early = await ask('consultant', revisionId, 'review');
    const own = await ask('consultant', revisionId);
    const stranger = await ask('administrator', revisionId);

    expect(early.statusCode, early.body).toBe(422);
    expect(early.json()).toMatchObject({ code: 'AI_HINT_SUBJECT_STATE_INVALID' });
    expect(own.statusCode, own.body).toBe(422);
    expect([403, 404], stranger.body).toContain(stranger.statusCode);
  });

  it('ends with a hint that shows the clause it rests on', async () => {
    await deliver(runId);

    const done = await get('contractor', `${base}/ai-hint-runs/${runId}`);
    expect(done.json(), done.body).toMatchObject({ status: 'completed', hintCount: 1 });
    const list = await get('contractor', `${base}/ai-hints?submittalRevisionId=${revisionId}`);
    expect(list.statusCode, list.body).toBe(200);
    const { data } = list.json<{ data: { id: string; clauses: object[] }[] }>();
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({ checkId: 'R1-01', audience: 'uploader' });
    expect(data[0]?.clauses.length).toBeGreaterThan(0);
    hintId = data[0]?.id ?? '';
    const one = await get('contractor', `${base}/ai-hints/${hintId}`);
    expect(one.statusCode, one.body).toBe(200);

    // The same event again writes nothing more.
    await deliver(runId);
    const { rows } = await run('select count(*)::int as hints from ai_hints');
    expect(rows).toEqual([{ hints: 1 }]);
  });

  it('books what the run cost', async () => {
    const { rows } = await run(
      `select spent_micro_usd > 0 as spent, reserved_micro_usd = 0 as settled
         from ai_budget_periods where feature = 'hints'`,
    );

    expect(rows).toEqual([{ spent: true, settled: true }]);
  });

  it.each(['consultant', 'administrator'])('is unknown to the %s', async (name) => {
    for (const url of [
      `${base}/ai-hint-runs/${runId}`,
      `${base}/ai-hints?submittalRevisionId=${revisionId}`,
      `${base}/ai-hints/${hintId}`,
    ]) {
      const response = await get(name, url);
      // The consultant sees the revision, so its list answers, and holds nothing of another's.
      if (response.statusCode === 200) expect(response.json()).toEqual({ data: [] });
      else expect([403, 404], response.body).toContain(response.statusCode);
    }
  });

  it('keeps the hint out of reach of another company in the database itself', async () => {
    const scope = {
      tenantId: TENANT,
      projectId: PROJECT,
      partyOrgId: who('consultant').organisationId,
    };

    const seen = await database.withScope(scope, async (tx) => {
      const result = await tx.execute(sql`
        select (select count(*) from ai_hints)::int + (select count(*) from ai_hint_runs)::int
             + (select count(*) from ai_hint_clause_refs)::int as rows`);
      return result.rows[0];
    });

    expect(seen).toEqual({ rows: 0 });
  });

  it('shows nothing once the hints are switched off', async () => {
    await run(`update ai_feature_settings set enabled = false where feature = 'hints'`);

    const list = await get('contractor', `${base}/ai-hints?submittalRevisionId=${revisionId}`);
    const one = await get('contractor', `${base}/ai-hints/${hintId}`);

    expect(list.statusCode, list.body).toBe(404);
    expect(one.statusCode, one.body).toBe(404);
  });
});
