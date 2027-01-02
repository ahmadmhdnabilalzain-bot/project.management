/** Baseline sets (design 02 §2.13.1), in real sessions. */
import { hashState } from '../../src/platform/audit/canonical-json.js';
import type { BaselineSetDetail, BaselineSets, ProblemDetails } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import { storeDrawingFile } from '../support/drawing-files.js';
import {
  call,
  fixture,
  join,
  type Person,
  run,
  startStory,
  stopStory,
  userOf,
} from './submittal-story.fixture.js';

const SETS = '/baseline-sets';

beforeAll(async () => {
  await startStory();
  await join('librarian');
}, 300_000);
afterAll(stopStory);

/** A drawing of the consultant with one revision, shared with the contractor unless kept back. */
async function revision(
  shared = true,
  disciplineCode = 'ARC',
  owner: Person = 'librarian',
): Promise<string> {
  const [orgId, recipient] =
    owner === 'librarian' ? [IDS.consultant, IDS.contractor] : [IDS.contractor, IDS.consultant];
  const drawing = await call(owner, 'POST', '/drawings', {
    body: {
      titleEn: 'Ground floor plan',
      disciplineCode,
      // A contractor draws shop drawings; the design is the consultant's.
      drawingType: owner === 'librarian' ? 'detailed_design' : 'shop_drawing',
    },
  });
  expect(drawing.statusCode, drawing.body).toBe(201);
  const drawingId = drawing.json<{ id: string }>().id;
  const made = await call(owner, 'POST', `/drawings/${drawingId}/revisions`, {
    body: { reasonForIssue: 'Tender' },
  });
  expect(made.statusCode, made.body).toBe(201);
  const id = made.json<{ id: string }>().id;
  await storeDrawingFile(fixture.postgres.adminPool, {
    tenantId: IDS.tenantA,
    projectId: IDS.projectA1,
    userId: userOf(owner),
    orgId,
    revisionId: id,
  });
  if (!shared) return id;
  const sent = await call(owner, 'POST', `/drawings/${drawingId}/revisions/${id}/share`, {
    body: { recipientOrgIds: [recipient] },
    version: 1,
  });
  expect(sent.statusCode, sent.body).toBe(200);
  return id;
}

async function takeBack(id: string, owner: Person = 'librarian'): Promise<void> {
  const { rows } = await run(`select drawing_id from drawing_revisions where id = $1`, [id]);
  const drawingId = (rows[0] as { drawing_id: string }).drawing_id;
  const path = `/drawings/${drawingId}/revisions/${id}/withdraw-to-wip`;
  const back = await call(owner, 'POST', path, { body: {}, version: 2 });
  expect(back.statusCode, back.body).toBe(200);
}

let names = 0;
async function draft(body: object = {}, who: Person = 'librarian') {
  names += 1;
  return call(who, 'POST', SETS, {
    body: { kind: 'tender', disciplineCode: 'ARC', name: `Tender set ${String(names)}`, ...body },
  });
}
async function started(body: object = {}): Promise<BaselineSetDetail> {
  const answer = await draft(body);
  expect(answer.statusCode, answer.body).toBe(201);
  return answer.json<BaselineSetDetail>();
}
const add = (setId: string, drawingRevisionId: string, who: Person = 'librarian') =>
  call(who, 'POST', `${SETS}/${setId}/items`, { body: { drawingRevisionId } });
const freeze = (set: { id: string; rowVersion: number }, who: Person = 'librarian') =>
  call(who, 'POST', `${SETS}/${set.id}/freeze`, { version: set.rowVersion });

async function frozen(disciplineCode = 'ARC', body: object = {}): Promise<BaselineSetDetail> {
  const set = await started({ disciplineCode, ...body });
  const added = await add(set.id, await revision(true, disciplineCode));
  expect(added.statusCode, added.body).toBe(200);
  const answer = await freeze(added.json<BaselineSetDetail>());
  expect(answer.statusCode, answer.body).toBe(200);
  return answer.json<BaselineSetDetail>();
}
const code = (answer: Awaited<ReturnType<typeof call>>) => answer.json<ProblemDetails>().code;

describe('who keeps the baseline sets', () => {
  it('lets the consultant’s side build a set that every company can read', async () => {
    const set = await started({ disciplineCode: 'STR' });
    const added = await add(set.id, await revision(true, 'STR'));
    expect(added.statusCode, added.body).toBe(200);

    for (const who of ['engineer', 'developer', 'stranger'] as const) {
      const read = await call(who, 'GET', `${SETS}/${set.id}`);
      expect(read.statusCode, `${who}: ${read.body}`).toBe(200);
      expect(read.json<BaselineSetDetail>().items).toHaveLength(1);
    }
    const listed = await call('engineer', 'GET', SETS);
    expect(listed.json<BaselineSets>().data.map((each) => each.id)).toContain(set.id);
  });

  it.each(['engineer', 'checker', 'manager', 'stranger'] as const)(
    'refuses a contractor’s %s every change',
    async (who) => {
      const set = await started();
      const id = await revision();
      expect((await draft({}, who)).statusCode).toBe(403);
      expect((await add(set.id, id, who)).statusCode).toBe(403);
      expect((await freeze(set, who)).statusCode).toBe(403);
    },
  );
});

describe('what goes into a set', () => {
  it('takes only a revision that has been sent out', async () => {
    const set = await started();

    const answer = await add(set.id, await revision(false));

    expect(answer.statusCode, answer.body).toBe(422);
    expect(code(answer)).toBe('REFERENCE_INVALID');
  });

  it('does not take a revision that was sent out and then taken back', async () => {
    const set = await started();
    const id = await revision();
    await takeBack(id);

    expect(code(await add(set.id, id))).toBe('REFERENCE_INVALID');
  });

  it('takes only a drawing of its own discipline', async () => {
    const set = await started();

    const answer = await add(set.id, await revision(true, 'STR'));

    expect(code(answer)).toBe('REFERENCE_INVALID');
  });

  it('asks an authority-approved set for its approval, and no other', async () => {
    const authority = {
      authorityKey: 'dm',
      approvalReference: 'BP-2026-114',
      stampDate: '2026-11-12',
    };

    expect((await draft({ kind: 'authority_approved' })).statusCode).toBe(400);
    expect((await draft({ authority })).statusCode).toBe(400);
    const set = await started({ kind: 'authority_approved', authority });
    expect(set.authority).toEqual(authority);
  });
});

describe('a frozen set', () => {
  it('records in the audit which bytes every item froze', async () => {
    const set = await frozen('STR');
    const ids = set.items.map((item) => item.id);
    const { rows } = await run(
      `select id, file_sha256 from baseline_set_items where id = any($1)`,
      [ids],
    );
    const hashes = new Map(
      (rows as { id: string; file_sha256: string }[]).map((row) => [row.id, row.file_sha256]),
    );
    const items = set.items.map((item) => ({ ...item, fileSha256: hashes.get(item.id) }));
    const { rows: entries } = await run(
      `select after_hash from audit_event where action = 'baseline_set.frozen'
        order by seq desc limit 1`,
      [],
    );

    expect((entries[0] as { after_hash: string }).after_hash).toEqual(
      hashState({ setId: set.id, items }),
    );
  });

  it('takes nothing more and gives nothing up, whoever asks', async () => {
    const set = await frozen('MEC');
    const item = set.items[0]?.id ?? '';

    const added = await add(set.id, await revision(true, 'MEC'));
    const removed = await call('librarian', 'DELETE', `${SETS}/${set.id}/items/${item}`);

    expect([added.statusCode, removed.statusCode]).toEqual([422, 422]);
    await expect(run(`delete from baseline_set_items where id = $1`, [item])).rejects.toMatchObject(
      { code: 'BL001' },
    );
    await expect(
      run(`update baseline_sets set name = 'Other' where id = $1`, [set.id]),
    ).rejects.toMatchObject({ code: 'BL001' });
  });

  it('is not frozen empty, nor from a stale read', async () => {
    const empty = await started();
    expect((await freeze(empty)).statusCode).toBe(422);

    const set = await started();
    await add(set.id, await revision());
    // Read before the drawing went in: not what would be frozen.
    expect((await freeze(set)).statusCode).toBe(409);
  });

  it('is not frozen with a revision that has been taken back since it was added', async () => {
    // A discipline of its own: nothing else may be the reason for the refusal.
    const set = await started({ disciplineCode: 'CIV' });
    const id = await revision(true, 'CIV');
    const added = (await add(set.id, id)).json<BaselineSetDetail>();
    await takeBack(id);

    const answer = await freeze(added);

    expect(answer.statusCode, answer.body).toBe(422);
  });

  it('answers a conflict when another set is frozen at the same moment', async () => {
    const [one, other] = await Promise.all(
      ['PLU', 'PLU'].map(async (disciplineCode) => {
        const set = await started({ disciplineCode });
        const added = await add(set.id, await revision(true, disciplineCode));
        return added.json<BaselineSetDetail>();
      }),
    );
    if (one === undefined || other === undefined) throw new Error('Two sets are needed.');
    // The other freeze has written and not committed: this one cannot see it, and collides.
    const rival = await fixture.postgres.adminPool.connect();
    try {
      await rival.query('begin');
      await rival.query(
        `update baseline_sets set status = 'frozen', frozen_at = now(), frozen_by = $2 where id = $1`,
        [other.id, userOf('librarian')],
      );
      const pending = freeze(one);
      await vi.waitFor(async () => {
        const { rows } = await run(
          `select 1 from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()`,
          [],
        );
        expect(rows).not.toHaveLength(0);
      });
      await rival.query('commit');

      const answer = await pending;

      expect(answer.statusCode, answer.body).toBe(409);
      expect(answer.json<ProblemDetails>().code).toBe('CONFLICT');
    } finally {
      rival.release();
    }
  });

  it('tells the keeper how many items are hidden from them', async () => {
    const set = await started({ disciplineCode: 'FIR' });
    const id = await revision(true, 'FIR', 'checker');
    const added = (await add(set.id, id)).json<BaselineSetDetail>();
    // Back in the contractor's work in progress: nobody else reads it, the keeper included.
    await takeBack(id, 'checker');

    const answer = await freeze(added);

    expect(answer.statusCode, answer.body).toBe(422);
    expect(answer.json<ProblemDetails>().detail).toContain(
      '1 drawing revision in this set is hidden from you',
    );
  });

  it('is replaced only by a set that says it replaces it', async () => {
    const first = await frozen('ELE');
    const empty_ = await started({ disciplineCode: 'ELE' });
    const rival = (await add(empty_.id, await revision(true, 'ELE'))).json<BaselineSetDetail>();

    expect((await freeze(rival)).statusCode).toBe(422);
    const next = await frozen('ELE', { supersedesSetId: first.id });

    const old = await call('engineer', 'GET', `${SETS}/${first.id}`);
    expect(old.json<BaselineSetDetail>().supersededAt).toBe(next.frozenAt);
  });
});
