import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  challengeFor,
  commit,
  consumed,
  count,
  eventsOf,
  newRecord,
  postgres,
  signedIn,
  signer,
  stored,
  useCommitDatabase,
  verdictOf,
} from './support/signature-commit.js';
import { IDS } from './support/workflow-harness.js';
import type { SignableRecord } from '../src/modules/signatures/ports.js';

/** Committing a signature: one transaction that writes evidence which then verifies on its own. */
useCommitDatabase();

describe('committing a signature', () => {
  it('writes evidence that verifies from the database alone and uses up the challenge', async () => {
    const record = await newRecord();
    const { challengeId } = await challengeFor(record);
    const authentication = await signedIn();

    const signature = await commit(challengeId, { authentication });

    await expect(verdictOf(signature.id)).resolves.toMatchObject({
      verdict: 'valid',
      findings: [],
    });
    expect(await consumed(challengeId)).toBe(1);
    const { rows } = await postgres.adminPool.query(
      `select e.step_up_event_id, e.challenge_id, d.ip_trunc, d.sid_hash
         from grt_signature_event e join prv_signature_detail d on d.signature_event_id = e.id
        where e.id = $1`,
      [signature.id],
    );
    expect(rows[0]).toEqual({
      step_up_event_id: authentication.eventId,
      challenge_id: challengeId,
      ip_trunc: '203.0.113.0/24',
      sid_hash: signer.sidHash,
    });
    expect(
      await count(
        `select count(*)::int as n from audit_event
          where action = 'signature.created' and record_id = $1`,
        [record.recordId],
      ),
    ).toBe(1);
  });

  it('chains the next signature of the record, strictly later', async () => {
    const record = await newRecord();
    const first = await commit((await challengeFor(record)).challengeId);
    const second = await commit((await challengeFor(record)).challengeId);

    expect(second.signedAt.getTime()).toBeGreaterThan(first.signedAt.getTime());
    await expect(verdictOf(second.id)).resolves.toMatchObject({ verdict: 'valid', findings: [] });
  });

  it('moves a signature past one that is dated a little ahead, and does not refuse it', async () => {
    const record = await newRecord();
    const ahead = new Date(Date.now() + 3_000);
    const first = await commit((await challengeFor(record)).challengeId, {
      change: { clock: () => Promise.resolve(ahead) },
    });

    const second = await commit((await challengeFor(record)).challengeId);

    expect(second.signedAt.getTime()).toBe(first.signedAt.getTime() + 1);
  });

  it('refuses a challenge a second time', async () => {
    const record = await newRecord();
    const { challengeId } = await challengeFor(record);
    await commit(challengeId);

    await expect(commit(challengeId)).rejects.toMatchObject({
      code: 'SIGNATURE_CHALLENGE_USED',
      status: 422,
    });
    expect(await eventsOf(record.recordId)).toBe(1);
  });

  it('refuses an expired challenge', async () => {
    const record = await newRecord();
    const { challengeId } = await challengeFor(record);

    await expect(
      commit(challengeId, {
        change: { clock: () => Promise.resolve(new Date(Date.now() + 301_000)) },
      }),
    ).rejects.toMatchObject({ code: 'SIGNATURE_CHALLENGE_EXPIRED', status: 422 });
  });

  it('does not know a challenge of another session, or one that does not exist', async () => {
    const { challengeId } = await challengeFor(await newRecord());

    await expect(commit(challengeId, { sidHash: 'e'.repeat(64) })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(commit(randomUUID())).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('refuses a record that changed since the challenge', async () => {
    const record = await newRecord();
    const { challengeId } = await challengeFor(record);
    stored.set(record.recordId, { ...record, rowVersion: 5 });

    await expect(commit(challengeId)).rejects.toMatchObject({ code: 'STALE_VERSION' });
    expect(await consumed(challengeId)).toBe(0);
  });

  it.each([
    ['older than five minutes', { at: new Date(Date.now() - 301_000) }],
    ['with no event in the audit chain', { inChain: false }],
    ["whose event is another person's", { userId: IDS.userReviewer2 }],
  ])('asks to sign in again for a sign-in %s', async (_name, options) => {
    const record = await newRecord();
    const { challengeId } = await challengeFor(record);
    const authentication = await signedIn(options);

    await expect(commit(challengeId, { authentication })).rejects.toMatchObject({
      code: 'STEP_UP_REQUIRED',
      status: 401,
    });
    expect(await eventsOf(record.recordId)).toBe(0);
  });

  it('records nothing when the key store cannot seal', async () => {
    const record = await newRecord();
    const { challengeId } = await challengeFor(record);
    const down = { sign: () => Promise.reject(new Error('the key store does not answer')) };

    await expect(commit(challengeId, { change: { sealer: down } })).rejects.toMatchObject({
      code: 'SIGNATURE_KEY_UNAVAILABLE',
      status: 503,
    });
    expect(await eventsOf(record.recordId)).toBe(0);
    expect(await consumed(challengeId)).toBe(0);
  });
});

describe('one signature of a person on a step in a cycle (RULINGS section 25)', () => {
  const stepId = randomUUID();
  const onStep = async (cycle: number, of?: SignableRecord) => {
    const record = of ?? (await newRecord());
    const signable: SignableRecord = {
      ...record,
      context: { workflowInstanceId: randomUUID(), stepId, cycle, outcome: 'approved' },
    };
    stored.set(record.recordId, signable);
    return signable;
  };

  it('refuses a second commit, though its challenge was made before the first', async () => {
    const record = await onStep(1);
    // Both challenges exist before anything is signed, so only the commit can refuse the second.
    const first = await challengeFor(record);
    const second = await challengeFor(record);
    await commit(first.challengeId, { stepId });

    await expect(commit(second.challengeId, { stepId })).rejects.toMatchObject({
      code: 'REFERENCE_INVALID',
    });

    expect(await eventsOf(record.recordId)).toBe(1);
    expect(await consumed(second.challengeId)).toBe(0);
  });

  it('signs the same step again in the next cycle', async () => {
    const record = await onStep(1);
    await commit((await challengeFor(record)).challengeId, { stepId });
    const again = await onStep(2, record);

    await commit((await challengeFor(again)).challengeId, { stepId });

    expect(await eventsOf(record.recordId)).toBe(2);
  });
});
