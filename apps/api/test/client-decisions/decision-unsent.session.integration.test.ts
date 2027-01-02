/**
 * What the other companies read while a decision is back with the company that raised it: the
 * version last sent. Changes appear when it is sent again, and never if it is withdrawn first.
 */
import type { DecisionDetail, DecisionListResponse, DecisionUpdateList } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  call,
  run,
  startStoryWith,
  stopStory,
} from '../document-control/submittal-story.fixture.js';
import {
  DECISIONS,
  decisionStep,
  readDecision,
  sentDecision,
  withSignedApprovals,
} from './decision-story.fixture.js';

beforeAll(async () => {
  await startStoryWith(withSignedApprovals);
});
afterAll(stopStory);

const stepped = async (who: string, id: string, verb: string, body?: Record<string, unknown>) => {
  const response = await decisionStep(who, id, verb, body);
  expect(response.statusCode, response.body).toBe(verb === 'supersede' ? 201 : 200);
  return response.json<DecisionDetail>();
};

const NEW_DATE = '2099-09-01';

/** The client sends it back, and the company that raised it rewrites the question. */
async function returnedAndRewritten(): Promise<DecisionDetail> {
  const sent = await sentDecision('manager');
  await stepped('developer', sent.id, 'return', { comment: 'Show a darker stone.' });
  const { rowVersion } = await readDecision('manager', sent.id);
  const edited = await call('manager', 'PATCH', `${DECISIONS}/${sent.id}`, {
    body: {
      titleEn: 'Rewritten question',
      dueDate: NEW_DATE,
      dueReasonCode: 'agreed_in_meeting',
    },
    version: rowVersion,
  });
  expect(edited.statusCode, edited.body).toBe(200);
  const added = await call('manager', 'POST', `${DECISIONS}/${sent.id}/options`, {
    body: { labelEn: 'Basalt', lang: 'en' },
  });
  expect(added.statusCode, added.body).toBe(201);
  return sent;
}

const shownTo = async (who: string, id: string) => {
  const decision = await readDecision(who, id);
  return {
    title: decision.titleEn,
    due: decision.dueDate,
    options: decision.options.map((option) => option.labelEn),
  };
};

const listedFrom = async (who: string, day: string) =>
  (await call(who, 'GET', `${DECISIONS}?dueAfter=${day}&limit=100`))
    .json<DecisionListResponse>()
    .data.map((row) => row.id);

const kinds = async (who: string, id: string) =>
  (await call(who, 'GET', `${DECISIONS}/${id}/updates`))
    .json<DecisionUpdateList>()
    .data.map((update) => update.kind);

const SENT = { title: 'Lobby floor finish', due: '2099-03-01', options: ['Marble', 'Granite'] };
const REWRITTEN = {
  title: 'Rewritten question',
  due: NEW_DATE,
  options: ['Marble', 'Granite', 'Basalt'],
};

describe('a returned decision', () => {
  it('is read as last sent by the others, on the record, the list and the history', async () => {
    const { id } = await returnedAndRewritten();

    expect(await shownTo('manager', id)).toEqual(REWRITTEN);
    expect(await shownTo('developer', id)).toEqual(SENT);
    expect(await listedFrom('manager', '2099-08-01')).toContain(id);
    expect(await listedFrom('developer', '2099-08-01')).not.toContain(id);
    expect(await listedFrom('developer', '2099-02-01')).toContain(id);
    expect(await kinds('manager', id)).toContain('redated');
    expect(await kinds('developer', id)).not.toContain('redated');

    await stepped('manager', id, 'submit');

    expect(await shownTo('developer', id)).toEqual(REWRITTEN);
    expect(await kinds('developer', id)).toContain('redated');
  });

  it('never shows the changes when it is withdrawn instead', async () => {
    const { id } = await returnedAndRewritten();

    await stepped('manager', id, 'withdraw', { reason: 'No longer needed.' });

    expect(await shownTo('developer', id)).toEqual(SENT);
    expect(await shownTo('manager', id)).toEqual(REWRITTEN);
  });

  it('keeps a file that has gone out, whatever is done to its role', async () => {
    const sent = await sentDecision('manager');
    const { id } = sent;
    await stepped('developer', id, 'return', { comment: 'Show a darker stone.' });
    const upload = await call('manager', 'POST', '/attachments', {
      body: {
        recordType: 'client_decision',
        recordId: id,
        filename: 'sample.pdf',
        contentType: 'application/pdf',
        sizeBytes: 12,
      },
    });
    const fileId = upload.json<{ attachment: { id: string } }>().attachment.id;
    await run(`update grt_attachments set status = 'quarantined', sha256 = $2 where id = $1`, [
      fileId,
      'c'.repeat(64),
    ]);
    await run(`update grt_attachments set status = 'clean' where id = $1`, [fileId]);
    const optionId = sent.options[0]?.id;
    const placed = await call('manager', 'POST', `${DECISIONS}/${id}/files`, {
      body: { attachmentId: fileId, role: 'option_image', optionId, containsPrices: false },
    });
    expect(placed.statusCode, placed.body).toBe(201);
    await stepped('manager', id, 'submit');
    await stepped('developer', id, 'return', { comment: 'Still too light.' });
    const row = (await readDecision('manager', id)).files.find(
      (file) => file.attachmentId === fileId,
    );

    const removed = await call('manager', 'DELETE', `${DECISIONS}/${id}/files/${row?.id}`);
    expect(removed.statusCode, removed.body).toBe(422);

    // Taking the option away takes the role, not the file from those who were sent it.
    const option = await call('manager', 'DELETE', `${DECISIONS}/${id}/options/${optionId}`);
    expect(option.statusCode, option.body).toBe(200);
    expect((await call('developer', 'GET', `/attachments/${fileId}`)).statusCode).toBe(200);
    expect((await readDecision('developer', id)).files.map((file) => file.attachmentId)).toEqual([
      fileId,
    ]);
  });
});

describe('a replacement that is withdrawn after it was sent', () => {
  it('leaves the decided one replaceable', async () => {
    const old = await sentDecision('manager');
    await stepped('developer', old.id, 'answer', { selectedOptionId: old.options[0]?.id });
    const body = { dueDate: '2099-06-01', dueReasonCode: 'agreed_in_meeting' };
    const next = await stepped('manager', old.id, 'supersede', body);
    await stepped('manager', next.id, 'submit');
    expect((await readDecision('manager', old.id)).supersededByDecisionId).toBe(next.id);

    await stepped('manager', next.id, 'withdraw', { reason: 'Keep the first answer.' });

    const standing = await readDecision('manager', old.id);
    expect(standing.supersededByDecisionId).toBeNull();
    expect(standing.actions).toEqual(['supersede']);
    const again = await stepped('manager', old.id, 'supersede', body);
    await stepped('manager', again.id, 'submit');
    expect((await readDecision('developer', old.id)).supersededByDecisionId).toBe(again.id);
  });
});
