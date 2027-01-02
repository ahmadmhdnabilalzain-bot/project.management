/**
 * A new revision of an approved sample (design material samples 3.2), over the real application
 * and real sessions: the approval stands while the next revision is drafted, reviewed or sent
 * back, a newer approval takes its place, and a rejection ends it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  call,
  command,
  commanded,
  COMMENT,
  decided,
  read as submittal,
  sentForReview,
  stopStory,
} from '../document-control/submittal-story.fixture.js';
import type { CustodyLog } from '@pm/contracts';
import { IDS } from '../grants/grants-fixture.js';
import {
  codeOf,
  complete,
  creation,
  fields,
  location,
  log as handIn,
  sampleOf,
  save,
  started,
} from './material-samples.fixture.js';
import {
  addPlace,
  answered,
  entry,
  entryOf,
  read,
  startRegisterStory,
  withdraw,
} from './approved-sample-register.fixture.js';

const second = '11111111-2222-4333-8444-555555555555';

beforeAll(async () => {
  await startRegisterStory();
  await addPlace(second, 'TB', 'Tower B');
});
afterAll(stopStory);

type Answer = 'approved' | 'revise_and_resubmit' | 'rejected';

/** The draft of the next revision, sent and answered by the consultant. */
async function sendAndAnswer(id: string, outcome: Answer): Promise<void> {
  await complete(id);
  await commanded('engineer', id, 'submit');
  await decided('checker', id, { outcome: 'approved' });
  await decided('resident', id, {
    outcome,
    ...(outcome === 'approved' ? {} : { comment: COMMENT }),
  });
}

async function revised(id: string, outcome: Answer, changed = {}): Promise<void> {
  await commanded('engineer', id, 'revisions');
  const saved = await save('engineer', id, fields(changed));
  expect(saved.statusCode, saved.body).toBe(200);
  await sendAndAnswer(id, outcome);
}

const actionsOf = async (id: string) => (await submittal('engineer', id)).actions;

describe('revising an approved sample', () => {
  it('is offered, and the approval stands while the next revision is a draft', async () => {
    const id = await answered();
    expect(await actionsOf(id)).toEqual(['startRevision']);

    await commanded('engineer', id, 'revisions');

    expect(await entry(id)).toMatchObject({ status: 'current', current: { versionNo: 1 } });
    expect(await actionsOf(id)).toEqual(
      expect.arrayContaining(['edit', 'submit', 'discardRevision']),
    );
    expect((await submittal('manager', id)).actions).not.toContain('withdraw');
    // The submittal says what the register says.
    expect(await submittal('engineer', id)).toMatchObject({
      state: 'draft',
      workMayProceed: true,
    });
  });

  it('is not offered for any other kind of submittal', async () => {
    const id = await sentForReview();
    await decided('checker', id, { outcome: 'approved' });
    await decided('resident', id, { outcome: 'approved' });

    expect(await actionsOf(id)).not.toContain('startRevision');
    expect((await command('engineer', id, 'revisions')).statusCode).toBe(422);
  });

  it('puts the newer approval in the register, with its own facts and places', async () => {
    const id = await answered();

    await revised(id, 'approved', {
      categoryCode: 'stone',
      systemCode: 'facade',
      responsibleOrganisationId: IDS.subcontractor,
      usageLocationNodeIds: [second],
      model: 'GC-700 Satin',
    });

    expect(await entry(id)).toMatchObject({
      status: 'current',
      categoryCode: 'stone',
      responsibleOrganisation: { nameEn: 'Subcontractor' },
      locations: [{ id: second }],
      current: { versionNo: 2, revisionNo: 2, model: 'GC-700 Satin' },
    });
  });

  it('keeps the earlier approval when the next revision is sent back', async () => {
    const id = await answered();

    await revised(id, 'revise_and_resubmit', { model: 'GC-700 Satin' });

    expect(await entry(id)).toMatchObject({
      status: 'current',
      current: { versionNo: 1, model: 'GC-600 Matt' },
    });
    // The project manager may close a submittal, but not one that was approved.
    expect((await submittal('manager', id)).actions).not.toContain('withdraw');
    const response = await command('manager', id, 'withdraw');
    expect(response.statusCode, response.body).toBe(422);
  });

  it('ends the approval when a later revision is rejected, until one is approved again', async () => {
    const id = await answered();

    await revised(id, 'rejected');

    expect(await entry(id)).toMatchObject({
      status: 'withdrawn',
      endedByRejection: true,
      withdrawnReason: null,
      current: { versionNo: 1 },
    });
    expect((await submittal('engineer', id)).workMayProceed).toBe(false);
    await commanded('engineer', id, 'revisions');
    expect((await submittal('engineer', id)).workMayProceed).toBe(false);
    await commanded('engineer', id, 'discard-revision');

    await revised(id, 'approved');

    expect(await entry(id)).toMatchObject({
      status: 'current',
      endedByRejection: false,
      current: { versionNo: 2, revisionNo: 4 },
    });
  });

  it('is not sent for a sample that the consultant withdrew', async () => {
    const id = await answered();
    const listed = await entry(id);
    expect((await withdraw('resident', listed.id, listed.rowVersion)).statusCode).toBe(200);
    await commanded('engineer', id, 'revisions');
    // The history still shows an approval; the register, which decides, has ended it.
    expect((await submittal('engineer', id)).workMayProceed).toBe(false);
    await complete(id);

    const response = await command('engineer', id, 'submit');

    expect(response.statusCode, response.body).toBe(422);
    expect(codeOf(response)).toBe('APPROVED_SAMPLE_NOT_CURRENT');
  });

  it('says work may not proceed once another sample has replaced the one under revision', async () => {
    const old = await answered();
    await commanded('engineer', old, 'revisions');
    expect((await submittal('engineer', old)).workMayProceed).toBe(true);

    await answered('approved', { replacesSubmittalId: old });

    expect(await submittal('engineer', old)).toMatchObject({
      state: 'draft',
      workMayProceed: false,
    });
  });

  it('is saved and sent for a sample that had itself replaced another', async () => {
    const old = await answered();
    const id = await answered('approved', { replacesSubmittalId: old });
    expect(await entry(old)).toMatchObject({ status: 'superseded' });

    await revised(id, 'approved', { replacesSubmittalId: old });

    expect(await entry(id)).toMatchObject({ status: 'current', current: { versionNo: 2 } });
    expect((await sampleOf('engineer', id)).sample.replacesSubmittalId).toBe(old);
  });

  it('still refuses a new sample that names the one already replaced', async () => {
    const old = await answered();
    await answered('approved', { replacesSubmittalId: old });

    const response = await call('engineer', 'POST', '/material-samples', {
      body: creation(fields({ replacesSubmittalId: old, usageLocationNodeIds: [location] })),
    });

    expect(response.statusCode, response.body).toBe(422);
  });
});

describe('the custody log of a sample that gets a new version', () => {
  const custodyPath = (entryId: string) => `/approved-samples/${entryId}/custody-events`;
  const disposeOf = async (entryId: string) => {
    const response = await call('resident', 'POST', custodyPath(entryId), {
      body: {
        eventKind: 'disposed',
        placeKind: null,
        placeText: null,
        holderOrganisationId: IDS.consultant,
      },
    });
    expect(response.statusCode, response.body).toBe(201);
  };
  const logOf = async (entryId: string) =>
    (await call('resident', 'GET', custodyPath(entryId))).json<CustodyLog>().data;

  /** The next revision, with the new sample handed in, approved. */
  async function approvedWithHandIn(id: string): Promise<void> {
    await commanded('engineer', id, 'revisions');
    expect((await save('engineer', id, fields())).statusCode).toBe(200);
    expect((await handIn('engineer', id)).statusCode).toBe(201);
    await sendAndAnswer(id, 'approved');
  }

  it('records where the new sample was handed in', async () => {
    const id = await answered();
    const { id: entryId } = await entry(id);
    await disposeOf(entryId);

    await approvedWithHandIn(id);

    expect(await logOf(entryId)).toMatchObject([
      { seq: 1, eventKind: 'disposed' },
      { seq: 2, eventKind: 'recorded', placeText: 'Site office' },
    ]);
    expect((await read('resident', entryId)).actions).toContain('custody');
  });

  it('opens again with no place when nobody said where the new sample is', async () => {
    const id = await answered();
    const { id: entryId } = await entry(id);
    await disposeOf(entryId);

    await revised(id, 'approved');

    expect(await entry(id)).toMatchObject({ custody: null });
    expect(await logOf(entryId)).toMatchObject([{ seq: 1, eventKind: 'disposed' }]);
    await disposeOf(entryId);
    expect(await logOf(entryId)).toHaveLength(2);
  });

  it('opens again when an approval is revived after a rejection', async () => {
    const id = await answered();
    const { id: entryId } = await entry(id);
    await disposeOf(entryId);
    await revised(id, 'rejected');
    expect((await read('resident', entryId)).actions).not.toContain('custody');

    await approvedWithHandIn(id);

    expect((await read('resident', entryId)).actions).toContain('custody');
    expect((await logOf(entryId)).at(-1)).toMatchObject({ eventKind: 'recorded' });
  });

  it('leaves a log that is still open as it is', async () => {
    const id = await answered();
    const { id: entryId } = await entry(id);

    await approvedWithHandIn(id);

    expect(await logOf(entryId)).toEqual([]);
  });
});

describe('throwing away the draft of a revision', () => {
  it('leaves the sample approved, and a later revision can be started', async () => {
    const id = await answered();
    await commanded('engineer', id, 'revisions');

    await commanded('engineer', id, 'discard-revision');

    const after = await submittal('engineer', id);
    expect(after).toMatchObject({ state: 'approved', revisionNo: 1, actions: ['startRevision'] });
    expect(await entry(id)).toMatchObject({ status: 'current', current: { versionNo: 1 } });
    await commanded('engineer', id, 'revisions');
    expect((await submittal('engineer', id)).revisionNo).toBe(3);
  });

  it.each([
    ['resident', 403],
    ['developer', 403],
    ['stranger', 404],
  ] as const)('is not open to the %s', async (who, status) => {
    const id = await answered();
    await commanded('engineer', id, 'revisions');
    const version = (await submittal('engineer', id)).rowVersion;

    const response = await call(who, 'POST', `/submittals/${id}/discard-revision`, { version });

    expect(response.statusCode, response.body).toBe(status);
    expect((await submittal('engineer', id)).state).toBe('draft');
  });

  it('is not offered for a first draft, which is withdrawn instead', async () => {
    const { submittalId } = await started();
    const version = (await submittal('engineer', submittalId)).rowVersion;

    expect(await actionsOf(submittalId)).not.toContain('discardRevision');
    const response = await call('engineer', 'POST', `/submittals/${submittalId}/discard-revision`, {
      version,
    });
    expect(response.statusCode, response.body).toBe(422);
    expect(await entryOf(submittalId)).toBeUndefined();
  });
});
