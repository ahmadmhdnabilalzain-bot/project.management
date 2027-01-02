/** An issued requirement revision in a baseline set (design M23 section 2.3), in real sessions. */
import type { BaselineSetDetail, ProblemDetails, RequirementRevision } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { issue, seedSection } from './requirements.fixture.js';
import { call, join, type Person, run, startStory, stopStory } from './submittal-story.fixture.js';

const SETS = '/baseline-sets';
let first: RequirementRevision;

beforeAll(async () => {
  await startStory();
  await seedSection();
  await join('designLead');
  await join('librarian');
  first = await issue(85);
}, 300_000);
afterAll(stopStory);

let names = 0;
async function started(disciplineCode = 'ELE'): Promise<BaselineSetDetail> {
  names += 1;
  const answer = await call('librarian', 'POST', SETS, {
    body: { kind: 'tender', disciplineCode, name: `Tender requirements ${String(names)}` },
  });
  expect(answer.statusCode, answer.body).toBe(201);
  return answer.json<BaselineSetDetail>();
}
const add = (setId: string, body: object, who: Person = 'librarian') =>
  call(who, 'POST', `${SETS}/${setId}/items`, { body });
const requirement = (revision: RequirementRevision) => ({
  requirementRevisionId: revision.revisionId,
});
const freeze = (set: BaselineSetDetail) =>
  call('librarian', 'POST', `${SETS}/${set.id}/freeze`, { version: set.rowVersion });
const code = (answer: Awaited<ReturnType<typeof call>>) => answer.json<ProblemDetails>().code;

describe('requirements in a baseline set', () => {
  it('are frozen as they were issued and read by every company', async () => {
    const set = await started();

    const added = await add(set.id, requirement(first));
    expect(added.statusCode, added.body).toBe(200);
    expect((await freeze(added.json<BaselineSetDetail>())).statusCode).toBe(200);
    await issue(75, { reason: 'The level was lowered after the freeze.' });

    for (const who of ['engineer', 'developer', 'stranger'] as const) {
      const read = await call(who, 'GET', `${SETS}/${set.id}`);
      expect(read.json<BaselineSetDetail>().items, `${who}: ${read.body}`).toEqual([
        {
          id: expect.any(String) as unknown,
          itemKind: 'requirements',
          requirementRevisionId: first.revisionId,
          systemCode: 'FA-1',
          revisionCode: '1',
        },
      ]);
    }
    const { rows } = await run(
      `select file_sha256 from baseline_set_items where requirement_revision_id = $1`,
      [first.revisionId],
    );
    expect(rows).toEqual([{ file_sha256: first.contentSha256 }]);
  });

  it('holds one revision of a system, added once however often it is sent', async () => {
    const set = await started();
    const later = await issue(70, { reason: 'Lowered again.' });

    await add(set.id, requirement(first));
    const again = await add(set.id, requirement(first));
    const second = await add(set.id, requirement(later));

    expect(again.json<BaselineSetDetail>().items).toHaveLength(1);
    expect(second.statusCode, second.body).toBe(422);
    const removed = await call(
      'librarian',
      'DELETE',
      `${SETS}/${set.id}/items/${again.json<BaselineSetDetail>().items[0]?.id ?? ''}`,
    );
    expect(removed.json<BaselineSetDetail>().items).toEqual([]);
  });

  it('refuses what is not an issued revision of the set’s discipline', async () => {
    const other = await started('ARC');
    const set = await started();

    const wrongTrade = await add(other.id, requirement(first));
    const unknown = await add(set.id, { requirementRevisionId: set.id });
    const both = await add(set.id, { ...requirement(first), drawingRevisionId: set.id });
    const neither = await add(set.id, {});
    const contractor = await add(set.id, requirement(first), 'engineer');

    expect([wrongTrade.statusCode, code(wrongTrade)]).toEqual([422, 'REFERENCE_INVALID']);
    expect([unknown.statusCode, code(unknown)]).toEqual([422, 'REFERENCE_INVALID']);
    expect([both.statusCode, neither.statusCode, contractor.statusCode]).toEqual([400, 400, 403]);
  });

  it('is an item of one kind only, also in the database', async () => {
    const set = await started();
    await add(set.id, requirement(first));

    const relabelled = run(
      `insert into baseline_set_items (tenant_id, project_id, set_id, item_kind,
         requirement_system_id, requirement_revision_id, revision_code, file_sha256,
         created_by, updated_by)
       select tenant_id, project_id, set_id, 'drawing', requirement_system_id,
         requirement_revision_id, revision_code, file_sha256, created_by, updated_by
         from baseline_set_items where set_id = $1`,
      [set.id],
    );

    await expect(relabelled).rejects.toThrow(/baseline_set_items_one_kind/);
  });
});
