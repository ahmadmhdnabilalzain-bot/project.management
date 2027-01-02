/**
 * The seal of the reviewing company on a signed review: the real session and decision route draw it,
 * and the register withholds it whenever the company or the signer may not use it.
 */
import { randomUUID } from 'node:crypto';
import type { SignatureChallengeResponse } from '@pm/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { RegisteredSeals } from '../src/modules/signatures/stamps/registered-seals.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { IDS } from './grants/grants-fixture.js';
import {
  call,
  COMMENT,
  fixture,
  openStep,
  type Person,
  read,
  run,
  signatureBody,
  startSignedReviewWorld,
  stepUp,
  stopSignedReviewWorld,
  users,
  waitingForConsultant,
} from './support/signed-review-world.js';

beforeAll(startSignedReviewWorld);
afterAll(stopSignedReviewWorld);

/** A one-pixel grey PNG, as the register stores an image. */
const SEAL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR42mNoAAAAggCByxOyYQAAAABJRU5ErkJggg==',
  'base64',
);

/** The consultant's review stamp, active, with the resident as its signatory. */
async function registeredStamp(): Promise<string> {
  const stampId = randomUUID();
  const owner = [IDS.tenantA, IDS.consultant];
  await run(
    `insert into org_stamp (id, tenant_id, owner_org_id, purpose, name, status, created_by)
     values ($1, $2, $3, 'review', 'Review stamp', 'active', gen_random_uuid())`,
    [stampId, ...owner],
  );
  await run(
    `insert into org_stamp_version (tenant_id, owner_org_id, stamp_id, version_no, image,
       image_sha256, text_en, text_ar, created_by)
     values ($1, $2, $3, 1, $4, $5, 'Consultant', 'استشاري', gen_random_uuid())`,
    [...owner, stampId, SEAL, 'ab'.repeat(32)],
  );
  await run(
    `insert into org_stamp_signatory (tenant_id, owner_org_id, stamp_id, user_id, role_label,
       authorised_by)
     values ($1, $2, $3, $4, 'Resident engineer', gen_random_uuid())`,
    [...owner, stampId, users.get('resident')],
  );
  return stampId;
}

const withdrawStamps = () =>
  run(
    `update org_stamp set status = 'revoked', revoked_by = gen_random_uuid(),
       revoke_requested_by = gen_random_uuid(), revoke_reason = 'retired',
       revoke_effective_from = now() where status <> 'revoked'`,
    [],
  );

describe('the seal of the reviewing company on a signed review', () => {
  const seals = () => new RegisteredSeals(new AuditWriter());
  const sealFor = (organisationId: string, who: Person) =>
    fixture.asParty(organisationId, (tx) =>
      seals().sealOf(tx, {
        organisationId,
        userId: users.get(who) ?? '',
        recordType: 'submittal_revision',
        recordId: randomUUID(),
        signedAt: new Date(),
      }),
    );

  afterEach(async () => {
    await withdrawStamps();
  });

  it('is drawn on the stamped file and the review sheet when a signatory signs, once on record', async () => {
    await registeredStamp();
    const { id, revisionId } = await waitingForConsultant();
    const open = await openStep('resident', id);
    await stepUp('resident');
    const asked = { outcome: 'approved_with_comments', comment: COMMENT };
    const issued = await call('resident', 'POST', '/signatures/challenges', {
      body: {
        ...asked,
        recordType: 'submittal',
        recordId: id,
        stepId: open.stepId,
        intentCode: 'approve_record',
      },
      version: (await read('resident', id)).rowVersion,
    });
    expect(issued.statusCode, issued.body).toBe(201);
    const { challengeId } = issued.json<SignatureChallengeResponse>();
    const decided = await call('resident', 'POST', `/workflow/steps/${open.stepId}/decisions`, {
      body: { ...asked, signature: signatureBody(challengeId) },
      version: open.rowVersion,
    });
    expect(decided.statusCode, decided.body).toBe(200);

    const { rows } = await run(
      `select s.content from grt_document_render_jobs j
         join grt_document_render_snapshots s on s.job_id = j.id
        where j.record_id = $1 and j.template = 'review-stamp'`,
      [revisionId],
    );
    expect(rows).toHaveLength(1);
    expect((rows[0] as { content: { images: unknown } }).content.images).toEqual({
      seal: SEAL.toString('base64'),
    });
    const { rows: sheet } = await run(
      `select s.content from grt_document_render_jobs j
         join grt_document_render_snapshots s on s.job_id = j.id
        where j.record_id = $1 and j.template = 'review-sheet'`,
      [revisionId],
    );
    expect(sheet).toHaveLength(1);
    expect((sheet[0] as { content: { images: unknown } }).content.images).toEqual({
      'stamp.image': SEAL.toString('base64'),
    });
    const { rows: audited } = await run(
      `select actor_id, record_type, record_id from audit_event where action = 'stamp.seal_drawn'`,
      [],
    );
    expect(audited).toEqual([
      {
        actor_id: users.get('resident'),
        record_type: 'submittal_revision',
        record_id: revisionId,
      },
    ]);
  });

  it.each([
    ['nobody authorised', `update org_stamp_signatory set user_id = $1`, 'checker'],
    ['an authority that ended', `update org_stamp_signatory set valid_to = now()`, null],
    [
      'an authority that has not begun',
      `update org_stamp_signatory set valid_from = now() + interval '1 day'`,
      null,
    ],
    [
      'a stamp still a draft',
      `update org_stamp set status = 'draft' where status = 'active'`,
      null,
    ],
    [
      'a stamp somebody asked to revoke',
      `update org_stamp set revoke_requested_by = gen_random_uuid(), revoke_reason = 'compromised',
         revoke_effective_from = now() where status = 'active'`,
      null,
    ],
    [
      'the submission stamp only',
      `update org_stamp set purpose = 'submission' where status = 'active'`,
      null,
    ],
    [
      'a revoked version',
      `update org_stamp_version set status = 'revoked', revoke_reason = 'compromised',
         revoke_effective_from = now()`,
      null,
    ],
  ] as const)('is not drawn with %s', async (_case, change, person) => {
    await registeredStamp();
    expect(await sealFor(IDS.consultant, 'resident')).toEqual(SEAL);

    await run(change, person === null ? [] : [users.get(person)]);

    expect(await sealFor(IDS.consultant, 'resident')).toBeUndefined();
  });

  it('is never another company’s', async () => {
    await registeredStamp();

    expect(await sealFor(IDS.contractor, 'resident')).toBeUndefined();
  });

  it('is not drawn for a company other than the one named, whatever the transaction shows', async () => {
    await registeredStamp();

    const seal = await fixture.asParty(IDS.consultant, (tx) =>
      seals().sealOf(tx, {
        organisationId: IDS.contractor,
        userId: users.get('resident') ?? '',
        recordType: 'submittal_revision',
        recordId: randomUUID(),
        signedAt: new Date(),
      }),
    );

    expect(seal).toBeUndefined();
  });
});
