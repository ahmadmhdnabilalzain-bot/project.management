/**
 * A signed review is revoked through the real session: who may, who may not, and what a check of the
 * signature says afterwards. One person is enough for a submittal.
 */
import type { SignatureRevocation, SignatureVerification } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  call,
  count,
  run,
  signedReturn,
  startSignedReviewWorld,
  stopSignedReviewWorld,
  type Person,
  users,
} from './support/signed-review-world.js';

beforeAll(startSignedReviewWorld);
afterAll(stopSignedReviewWorld);

async function signedSignature(): Promise<string> {
  const id = await signedReturn();
  const { rows } = await run(`select id from grt_signature_event where record_id = $1`, [id]);
  return (rows[0] as { id: string }).id;
}

const revoke = (who: Person, signatureId: string, reasonCode = 'signed_in_error') =>
  call(who, 'POST', `/signatures/${signatureId}/revoke`, { body: { reasonCode } });

const verdictFor = async (who: Person, signatureId: string) => {
  const checked = await call(who, 'POST', `/signatures/${signatureId}/verify`);
  expect(checked.statusCode, checked.body).toBe(200);
  return checked.json<SignatureVerification>();
};

describe('revoking the signature of a review', () => {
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

    expect(await count('select count(*)::int as n from grt_signature_revocation', [])).toBe(0);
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
