/**
 * A signed review is revoked through the real session: who may, who may not, and what a check of the
 * signature says afterwards. One person is enough for a submittal.
 */
import type { SignatureRevocation, SignatureVerification } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  call,
  count,
  fixture,
  run,
  signedReturn,
  startSignedReviewWorld,
  stepUp,
  stopSignedReviewWorld,
  type Person,
  users,
} from './support/signed-review-world.js';
import {
  bothAtOnce,
  insertedAs,
  requestRow,
  revocationRow,
  type RevokedSignature,
} from './support/revocation-writes.js';

beforeAll(startSignedReviewWorld);
afterAll(stopSignedReviewWorld);

async function signedSignature(): Promise<string> {
  const id = await signedReturn();
  const { rows } = await run(`select id from grt_signature_event where record_id = $1`, [id]);
  return (rows[0] as { id: string }).id;
}

const ask = (who: Person, signatureId: string, reasonCode: string) =>
  call(who, 'POST', `/signatures/${signatureId}/revoke`, { body: { reasonCode } });

/** One sign-in by second factor for each person, shared by requests made at the same time. */
const raised = new Map<Person, Promise<void>>();

const revoke = async (who: Person, signatureId: string, reasonCode = 'signed_in_error') => {
  const signedIn = raised.get(who) ?? stepUp(who);
  raised.set(who, signedIn);
  await signedIn;
  return ask(who, signatureId, reasonCode);
};

const verdictFor = async (who: Person, signatureId: string) => {
  const checked = await call(who, 'POST', `/signatures/${signatureId}/verify`);
  expect(checked.statusCode, checked.body).toBe(200);
  return checked.json<SignatureVerification>();
};

describe('revoking the signature of a review', () => {
  // First: nobody who may revoke has signed in with a second factor yet.
  it('asks for the second factor, as signing does, once the caller may revoke', async () => {
    const signatureId = await signedSignature();

    const withoutRight = await ask('controller', signatureId, 'signed_in_error');
    expect(withoutRight.statusCode, withoutRight.body).toBe(403);
    const refused = await ask('designLead', signatureId, 'signed_in_error');

    expect(refused.statusCode, refused.body).toBe(401);
    expect(refused.json()).toMatchObject({ code: 'STEP_UP_REQUIRED', params: { acr: 'pm-mfa' } });
    expect(await count('select count(*)::int as n from grt_signature_revocation', [])).toBe(0);
    expect((await revoke('designLead', signatureId)).statusCode).toBe(200);
  });

  it('is refused for the signer, for another company and for a role without the right', async () => {
    const signatureId = await signedSignature();

    const own = await revoke('resident', signatureId);
    expect(own.statusCode, own.body).toBe(403);
    // The contractor's project manager holds the right, and the signature is not their company's.
    const other = await revoke('manager', signatureId);
    expect(other.statusCode, other.body).toBe(403);
    const without = await revoke('controller', signatureId);
    expect(without.statusCode, without.body).toBe(403);
    const rival = await revoke('rival', signatureId);
    expect([403, 404], rival.body).toContain(rival.statusCode);
    const unknownReason = await revoke('designLead', signatureId, 'changed_my_mind');
    expect(unknownReason.statusCode, unknownReason.body).toBe(400);

    expect(
      await count(
        'select count(*)::int as n from grt_signature_revocation where signature_event_id = $1',
        [signatureId],
      ),
    ).toBe(0);
    expect((await verdictFor('controller', signatureId)).verdict).toBe('valid');
  });

  it('is refused where the role reaches only another discipline', async () => {
    const signatureId = await signedSignature();
    const limit = (disciplines: string) =>
      run(
        `update project_member_roles set abac_conditions = $2
          where project_member_id = (select id from project_members where user_id = $1)`,
        [users.get('designLead'), `{"disciplines": ${disciplines}, "locations": "all"}`],
      );
    await limit('["MEP"]');
    // A second role that reads everything and revokes nothing, so the record is not hidden.
    await run(
      `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
       select tenant_id, id, 'consultant_hse_adviser', '{"disciplines": "all", "locations": "all"}'
         from project_members where user_id = $1`,
      [users.get('designLead')],
    );

    const elsewhere = await revoke('designLead', signatureId);

    await run(
      `delete from project_member_roles where role_key = 'consultant_hse_adviser'
          and project_member_id = (select id from project_members where user_id = $1)`,
      [users.get('designLead')],
    );
    await limit('"all"');
    expect(elsewhere.statusCode, elsewhere.body).toBe(403);
  });

  it('is done by the design lead of the signer’s company, once, and is then told', async () => {
    const signatureId = await signedSignature();

    const done = await revoke('designLead', signatureId, 'account_compromised');

    expect(done.statusCode, done.body).toBe(200);
    expect(done.json<SignatureRevocation>()).toMatchObject({
      signatureId,
      status: 'revoked',
      reasonCode: 'account_compromised',
    });
    const checked = await verdictFor('controller', signatureId);
    expect(checked.verdict).toBe('revoked');
    expect(checked.findings.filter((finding) => finding.severity === 'integrity')).toEqual([]);

    const again = await revoke('designLead', signatureId);
    expect(again.statusCode, again.body).toBe(422);
    expect(again.json()).toMatchObject({ code: 'SIGNATURE_ALREADY_REVOKED' });

    // The audit chain keeps hashes; the sealed row keeps the reason.
    const { rows: audited } = await run(
      `select action from audit_event where action = 'signature.revoked'
        and record_id = (select record_id from grt_signature_event where id = $1)`,
      [signatureId],
    );
    expect(audited).toHaveLength(1);
    const { rows: told } = await run(
      `select payload from outbox_event where event_type = 'signature.revoked.v1' and payload->>'signature_id' = $1`,
      [signatureId],
    );
    expect(told).toHaveLength(1);
  });

  it('is refused by the database in another company’s name, or in the signer’s', async () => {
    const signatureId = await signedSignature();
    const { rows } = await run(
      `select e.id, e.tenant_id, e.project_id, e.record_type, e.record_id, e.signer_user_id,
              e.signer_org_id, k.kid
         from grt_signature_event e join signature_key k on k.tenant_id = e.tenant_id
        where e.id = $1 limit 1`,
      [signatureId],
    );
    const signature = rows[0] as RevokedSignature & {
      signer_user_id: string;
      signer_org_id: string;
      kid: string;
    };
    const { rows: people } = await run(
      `select u.id as user_id, p.organisation_id
         from users u
         join project_members m on m.user_id = u.id
         join participants p on p.id = m.participant_id
        where u.id = any($1)`,
      [[users.get('designLead'), users.get('manager')]],
    );
    const organisationOf = (userId: string) =>
      (people as { user_id: string; organisation_id: string }[]).find(
        (row) => row.user_id === userId,
      )?.organisation_id ?? '';
    const own = signature.signer_org_id;
    const colleague = users.get('designLead') ?? '';
    const signer = signature.signer_user_id;
    // The company that sent the submittal: it holds a grant on the record, so the grant lets its
    // rows through and only the rule on whose signature it is stands in the way.
    const outsider = users.get('manager') ?? '';
    const other = organisationOf(outsider);
    expect(organisationOf(colleague)).toBe(own);
    expect(other).not.toBe(own);
    const pool = fixture.postgres.adminPool;
    const ask = (scope: string, by: string, organisationId = scope) =>
      insertedAs(
        pool,
        scope,
        'grt_signature_revocation_request',
        requestRow(signature, { by, organisationId }),
      );
    const write = (scope: string, by: string, second: string | null, organisationId = scope) =>
      insertedAs(
        pool,
        scope,
        'grt_signature_revocation',
        revocationRow(signature, { by, organisationId, second, sealKid: signature.kid }),
      );

    expect(await ask(own, colleague)).toBe('inserted');
    expect(await ask(own, signer)).toBe('42501');
    expect(await ask(other, outsider)).toBe('42501');
    expect(await ask(own, colleague, other)).toBe('42501');

    expect(await write(own, colleague, outsider)).toBe('inserted');
    expect(await write(own, signer, colleague)).toBe('42501');
    expect(await write(own, colleague, signer)).toBe('42501');
    expect(await write(other, outsider, null)).toBe('42501');
    expect(await write(own, colleague, null, other)).toBe('42501');

    // One person is enough for a submittal, and for no other record of this class.
    expect(await write(own, colleague, null)).toBe('inserted');
    expect(await write(own, colleague, colleague)).toBe('23514');
    const row = revocationRow(
      { ...signature, record_type: 'variation' },
      { by: colleague, organisationId: own, sealKid: signature.kid },
    );
    const columns = Object.keys(row);
    const places = columns.map((_, index) => `$${String(index + 1)}`);
    // As the owner of the table, so that no row policy answers before the constraint does.
    await expect(
      pool.query(
        `insert into grt_signature_revocation (${columns.join(', ')}) values (${places.join(', ')})`,
        Object.values(row),
      ),
    ).rejects.toMatchObject({ constraint: 'grt_signature_revocation_second_person' });
  });

  it('answers one of two requests made at the same time, and tells the other it is done', async () => {
    const signatureId = await signedSignature();
    const ask = async () => (await revoke('designLead', signatureId)).statusCode;

    const answers = await bothAtOnce(
      fixture.postgres.adminPool,
      'grt_signature_revocation',
      ask,
      ask,
    );

    expect(answers.sort()).toEqual([200, 422]);
  });

  it('verifies as invalid when the stored revocation no longer matches its seal', async () => {
    const signatureId = await signedSignature();
    expect((await revoke('designLead', signatureId)).statusCode).toBe(200);
    // Only the owner of the schema can get past the append-only trigger.
    await run(
      `alter table grt_signature_revocation disable trigger grt_signature_revocation_append_only`,
      [],
    );
    await run(
      `update grt_signature_revocation set reason_code = 'fraud_suspected' where signature_event_id = $1`,
      [signatureId],
    );
    await run(
      `alter table grt_signature_revocation enable always trigger grt_signature_revocation_append_only`,
      [],
    );

    expect((await verdictFor('controller', signatureId)).verdict).toBe('invalid');
  });
});
