/**
 * Who hears that a signature was revoked, through the real route and the worker's own planner.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signatureReadings } from '../src/modules/notification-sources.js';
import type { SignatureReadingPort } from '../src/modules/signatures/ports.js';
import { SignableRecords } from '../src/modules/signatures/services/signable-records.js';
import { signatureRevokedNotification } from '../src/modules/signatures/signature-revocation.notifications.js';
import { IDS } from './grants/grants-fixture.js';
import { recordingLogger } from './events/support.js';
import { deliverRevocationNotices } from './support/revocation-notices.js';
import {
  app,
  call,
  fixture,
  run,
  signedReturn,
  startSignedReviewWorld,
  stepUp,
  stopSignedReviewWorld,
  users,
  type Person,
} from './support/signed-review-world.js';

beforeAll(startSignedReviewWorld);
afterAll(stopSignedReviewWorld);

const NOTICE = 'signature.revoked';

async function revokedReview(): Promise<{ recordId: string; signatureId: string }> {
  const recordId = await signedReturn();
  const { rows } = await run(`select id from grt_signature_event where record_id = $1`, [recordId]);
  const signatureId = (rows[0] as { id: string }).id;
  await stepUp('designLead');
  const done = await call('designLead', 'POST', `/signatures/${signatureId}/revoke`, {
    body: { reasonCode: 'account_compromised' },
  });
  expect(done.statusCode, done.body).toBe(200);
  return { recordId, signatureId };
}

const toldOf = async (recordId: string): Promise<Person[]> => {
  const { rows } = await run(
    `select recipient_user_id as id from notification where record_id = $1 and type_key = $2`,
    [recordId, NOTICE],
  );
  const ids = new Set((rows as { id: string }[]).map((row) => row.id));
  return [...users].filter(([, id]) => ids.has(id)).map(([name]) => name);
};

describe('a revoked signature', () => {
  it('is told to the other companies that took part, without the reason', async () => {
    const { recordId } = await revokedReview();

    await deliverRevocationNotices(fixture.database, {
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      run,
    });

    const told = await toldOf(recordId);
    // The contractor's people who sent it, checked it and hold it now. Not the signer's company.
    expect(told.sort()).toEqual(['checker', 'engineer', 'manager']);
    const { rows } = await run(`select params from notification where record_id = $1`, [recordId]);
    expect(JSON.stringify(rows)).not.toContain('compromised');
  });

  it('is not told to a company that does not read the step that was signed', async () => {
    const { recordId, signatureId } = await revokedReview();
    const real = signatureReadings().get('submittal');
    if (real === undefined) throw new Error('submittals are read');
    const noSteps: SignatureReadingPort = {
      filesWithHash: (tx, request) => real.filesWithHash(tx, request),
      read: async (tx, request) => {
        const held = await real.read(tx, request);
        return held === undefined ? undefined : { ...held, steps: new Map() };
      },
    };
    const type = signatureRevokedNotification(
      fixture.database,
      recordingLogger(),
      new Map([['submittal', noSteps]]),
    );

    const told = await fixture.database.withScope(
      { tenantId: IDS.tenantA, projectId: IDS.projectA1 },
      (tx) =>
        type.recipients({
          tx,
          event: {
            envelope: { tenantId: IDS.tenantA, projectId: IDS.projectA1 },
            payload: {
              signature_id: signatureId,
              record_type: 'submittal',
              record_id: recordId,
              reason_code: 'account_compromised',
              revoked_by: users.get('designLead'),
            },
          } as never,
        }),
    );

    expect(told).toEqual([]);
  });

  it('can be told for every record type that can be signed', () => {
    const signable = app.app.get(SignableRecords, { strict: false });

    expect([...signatureReadings().keys()].sort()).toEqual(
      // A type with no reading has no route that revokes it, so there is nobody to tell.
      signable
        .all()
        .filter((port) => port.reading !== undefined)
        .map((port) => port.recordType)
        .sort(),
    );
  });
});
