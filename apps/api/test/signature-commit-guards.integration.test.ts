import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SignableRecords } from '../src/modules/signatures/services/signable-records.js';
import { NoActiveSealKeyError } from '../src/modules/signatures/signature-keys.js';
import {
  challengeFor,
  commit,
  consumed,
  dependencies,
  eventsOf,
  keyPort,
  newRecord,
  personKeys,
  postgres,
  signedIn,
  stored,
  useCommitDatabase,
  verdictOf,
} from './support/signature-commit.js';
import { grant, IDS } from './support/workflow-harness.js';

/** One test for each thing a commit must not let through, and for what happens when two meet. */
useCommitDatabase();

async function ready() {
  const record = await newRecord();
  return { record, ...(await challengeFor(record)) };
}

/** Both callers wait here until the second one arrives. */
function meetingPoint() {
  let arrived = 0;
  let open: () => void = () => undefined;
  const both = new Promise<void>((resolve) => (open = resolve));
  return () => {
    arrived += 1;
    if (arrived === 2) open();
    return both;
  };
}

const outcomes = (results: PromiseSettledResult<unknown>[]) =>
  results.map((result) =>
    result.status === 'fulfilled' ? 'signed' : (result.reason as { code: string }).code,
  );

/** Moves a challenge's expiry close. Its guard forbids that, so the test switches it off. */
async function expireIn(challengeId: string, interval: string): Promise<void> {
  const client = await postgres.adminPool.connect();
  try {
    await client.query('begin');
    await client.query('alter table grt_signature_challenge disable trigger user');
    await client.query(
      'update grt_signature_challenge set expires_at = clock_timestamp() + $2::interval where id = $1',
      [challengeId, interval],
    );
    await client.query('alter table grt_signature_challenge enable trigger user');
    await client.query('commit');
  } finally {
    client.release();
  }
}

describe('what a commit still does', () => {
  it('signs in a transaction that was open for longer than the clock tolerance', async () => {
    const { challengeId } = await ready();

    await expect(commit(challengeId, { openFor: 5.5 })).resolves.toHaveProperty('id');
  });

  it('signs from a phone', async () => {
    const { challengeId } = await ready();

    const signature = await commit(challengeId, { channel: 'mobile_bearer' });

    await expect(verdictOf(signature.id)).resolves.toMatchObject({ verdict: 'valid' });
  });
});

describe('what a commit refuses', () => {
  it('says so when the challenge expires while the seal is made', async () => {
    const { record, challengeId } = await ready();
    await expireIn(challengeId, '1 second');
    const slow = {
      sign: async (...args: Parameters<typeof keyPort.sign>) => {
        await new Promise((done) => setTimeout(done, 1_500));
        return keyPort.sign(...args);
      },
    };

    await expect(commit(challengeId, { change: { sealer: slow } })).rejects.toMatchObject({
      code: 'SIGNATURE_CHALLENGE_EXPIRED',
      status: 422,
    });
    expect(await eventsOf(record.recordId)).toBe(0);
  });

  it('refuses a sign-in weaker than the act needs', async () => {
    const { record, challengeId } = await ready();
    const authentication = await signedIn({ acr: 'pm-password' });

    await expect(
      commit(challengeId, { authentication, minimumAcr: 'pm-mfa' }),
    ).rejects.toMatchObject({ code: 'STEP_UP_REQUIRED' });
    expect(await eventsOf(record.recordId)).toBe(0);
  });

  it('accepts no other kind of sign-in event as evidence', async () => {
    const { challengeId } = await ready();
    const authentication = await signedIn({ action: 'auth.stepup.success' });

    await expect(commit(challengeId, { authentication })).rejects.toMatchObject({
      code: 'STEP_UP_REQUIRED',
    });
  });

  it('does not know a challenge or a record of another project', async () => {
    const { record, challengeId } = await ready();

    await expect(commit(challengeId, { projectId: randomUUID() })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    stored.set(record.recordId, { ...record, projectId: randomUUID() });
    await expect(commit(challengeId)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('records nothing when there is no active seal key', async () => {
    const { record, challengeId } = await ready();
    const sealKeys = { lockActive: () => Promise.reject(new NoActiveSealKeyError()) };

    await expect(commit(challengeId, { change: { sealKeys } })).rejects.toMatchObject({
      code: 'SIGNATURE_KEY_UNAVAILABLE',
    });
    expect(await eventsOf(record.recordId)).toBe(0);
    expect(await consumed(challengeId)).toBe(0);
  });
});

describe('two commits at once', () => {
  it('uses one challenge once', async () => {
    const { record, challengeId } = await ready();
    const [first, second] = [await signedIn(), await signedIn()];

    const results = await Promise.allSettled([
      commit(challengeId, { authentication: first }),
      commit(challengeId, { authentication: second }),
    ]);

    expect(outcomes(results).sort()).toEqual(['SIGNATURE_CHALLENGE_USED', 'signed']);
    expect(await eventsOf(record.recordId)).toBe(1);
  });

  it('keeps one chain even when the record module does not lock', async () => {
    const record = await newRecord();
    const attempt = async () => ({
      challengeId: (await challengeFor(record)).challengeId,
      authentication: await signedIn(),
    });
    const attempts = [await attempt(), await attempt()];
    const meet = meetingPoint();
    const { signers } = dependencies();
    const change = {
      signers: {
        describe: async (...args: Parameters<typeof signers.describe>) => {
          await meet();
          return signers.describe(...args);
        },
      },
    };

    const results = await Promise.allSettled(
      attempts.map(({ challengeId, authentication }) =>
        commit(challengeId, { authentication, change }),
      ),
    );

    expect(outcomes(results).sort()).toEqual(['STALE_VERSION', 'signed']);
    expect(await eventsOf(record.recordId)).toBe(1);
  });
});

describe('what a commit asks of others', () => {
  it('asks the record module to hold the record', async () => {
    const { record, challengeId } = await ready();
    const asked: boolean[] = [];
    const records = new SignableRecords();
    records.register({
      recordType: 'submittal',
      recordClass: 'GRT',
      revocationApprovals: 1,
      load: (_tx, { forUpdate }) => {
        asked.push(forUpdate);
        return Promise.resolve(record);
      },
    });

    await commit(challengeId, { change: { records } });

    expect(asked).toEqual([true]);
  });

  it('starts a chain of its own for a record of another type with the same id', async () => {
    const { record, challengeId } = await ready();
    await commit(challengeId);
    await grant(postgres, 'rfi', record.recordId, IDS.orgConsultant);
    const twin = { ...record, recordType: 'rfi' };
    const records = new SignableRecords();
    records.register({
      recordType: 'rfi',
      recordClass: 'GRT',
      revocationApprovals: 1,
      load: () => Promise.resolve(twin),
    });
    const asked = await challengeFor(twin, records);

    const signature = await commit(asked.challengeId, { change: { records } });

    const { rows } = await postgres.adminPool.query(
      'select prev_evidence_sha256 from grt_signature_event where id = $1',
      [signature.id],
    );
    expect(rows[0]).toEqual({ prev_evidence_sha256: null });
  });

  it.each([
    ['signs', keyPort.sign.bind(keyPort)],
    ['cannot seal', () => Promise.reject(new Error('the key store does not answer'))],
  ])("wipes the signer's key material when it %s", async (_name, sign) => {
    const { challengeId } = await ready();
    const handed: Uint8Array[] = [];
    const spy = {
      forSubject: async (...args: Parameters<typeof personKeys.forSubject>) => {
        const key = await personKeys.forSubject(...args);
        handed.push(key.keyMaterial);
        return key;
      },
    };

    await commit(challengeId, { change: { personKeys: spy, sealer: { sign } } }).catch(
      () => undefined,
    );

    expect(handed).toHaveLength(1);
    expect(handed[0]?.every((byte) => byte === 0)).toBe(true);
  });
});
