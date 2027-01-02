/**
 * The signature of an approved variation is revoked only by two people of the signer's company, and
 * the database itself refuses a revocation in another name or by the signer.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { SignatureRevocation, SignatureVerification } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { seatsOn } from './support/seats.js';
import {
  BASE,
  call,
  fixture,
  PROJECT,
  run,
  TENANT,
  useVariationWorld,
  who,
} from './support/variation-session.js';
import { awaitingOwner, signed } from './support/variation-signing.js';

useVariationWorld(undefined, {
  CRYPTO_KEY_PROVIDER: 'development',
  CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
});

async function representative() {
  const person = await seatsOn(run, TENANT).colleague(
    PROJECT,
    who.director,
    'developer_representative',
  );
  await run(
    `update project_member_roles set abac_conditions = '{"disciplines": "all", "locations": "all"}'
      where project_member_id = (select id from project_members where user_id = $1)`,
    [person.userId],
  );
  return person;
}

interface Signature {
  readonly id: string;
  readonly record_id: string;
  readonly signer_user_id: string;
  readonly signer_org_id: string;
}

async function approvedSignature(): Promise<Signature> {
  const variation = await awaitingOwner();
  await signed(variation, 'approved', 'approve_record');
  const { rows } = await run(
    `select id, record_id, signer_user_id, signer_org_id from signature_event where record_id = $1`,
    [variation.id],
  );
  return rows[0] as Signature;
}

const revoke = (person: typeof who.director, signatureId: string, reasonCode: string) =>
  call(person, 'POST', `${BASE}/signatures/${signatureId}/revoke`, { body: { reasonCode } });

const verdict = async (signatureId: string) => {
  const checked = await call(who.manager, 'POST', `${BASE}/signatures/${signatureId}/verify`);
  expect(checked.statusCode, checked.body).toBe(200);
  return checked.json<SignatureVerification>().verdict;
};

const statusOf = async (answer: ReturnType<typeof revoke>) => {
  const response = await answer;
  expect(response.statusCode, response.body).toBe(200);
  return response.json<SignatureRevocation>().status;
};

const rowsOf = async (table: string, signatureId: string) =>
  (await run(`select * from ${table} where signature_event_id = $1`, [signatureId]))
    .rows as unknown[];

/** One insert as the application would make it for this company; the code of what stopped it. */
async function insertedAs(organisationId: string, signature: Signature, requestedBy: string) {
  const client = await fixture.adminPool.connect();
  try {
    await client.query('begin');
    await client.query('set local role pm_app');
    for (const [name, value] of [
      ['app.tenant_id', TENANT],
      ['app.project_id', PROJECT],
      ['app.party_org_id', organisationId],
    ]) {
      await client.query('select set_config($1, $2, true)', [name, value]);
    }
    await client.query(
      `insert into signature_revocation_request (id, tenant_id, project_id, record_type, record_id,
         signature_event_id, reason_code, requested_by, requested_by_org_id)
       values ($1, $2, $3, 'variation', $4, $5, 'fraud_suspected', $6, $7)`,
      [
        randomUUID(),
        TENANT,
        PROJECT,
        signature.record_id,
        signature.id,
        requestedBy,
        organisationId,
      ],
    );
    return 'inserted';
  } catch (error) {
    return (error as { code: string }).code;
  } finally {
    await client.query('rollback');
    client.release();
  }
}

describe('revoking the signature of an approval', () => {
  it('needs a second person of the signer’s company, asking for the same reason', async () => {
    const signature = await approvedSignature();
    const [first, second] = [await representative(), await representative()];

    expect(await statusOf(revoke(first, signature.id, 'authority_withdrawn'))).toBe(
      'awaiting_second_person',
    );
    // Asking twice is one request, and another reason is another request.
    expect(await statusOf(revoke(first, signature.id, 'authority_withdrawn'))).toBe(
      'awaiting_second_person',
    );
    expect(await statusOf(revoke(second, signature.id, 'signed_in_error'))).toBe(
      'awaiting_second_person',
    );
    expect(await verdict(signature.id)).toBe('valid');

    expect(await statusOf(revoke(second, signature.id, 'authority_withdrawn'))).toBe('revoked');

    expect(await verdict(signature.id)).toBe('revoked');
    expect(await rowsOf('signature_revocation', signature.id)).toMatchObject([
      {
        reason_code: 'authority_withdrawn',
        revoked_by: first.userId,
        second_approver_id: second.userId,
      },
    ]);
    expect(await rowsOf('grt_signature_revocation', signature.id)).toEqual([]);
  });

  /** The ways a person can stop being allowed to revoke after they asked. */
  it.each([
    [
      'lost the role',
      `delete from project_member_roles where project_member_id in
        (select id from project_members where user_id = $1)`,
    ],
    ['left the project', `update project_members set deleted_at = now() where user_id = $1`],
    ['been deactivated', `update memberships set status = 'inactive' where user_id = $1`],
    ['had the account closed', `update users set deleted_at = now() where id = $1`],
  ])('does not count a first person who has since %s', async (_how, change) => {
    const signature = await approvedSignature();
    const [first, second, third] = [
      await representative(),
      await representative(),
      await representative(),
    ];
    await statusOf(revoke(first, signature.id, 'account_compromised'));
    await run(change, [first.userId]);

    expect(await statusOf(revoke(second, signature.id, 'account_compromised'))).toBe(
      'awaiting_second_person',
    );
    expect(await verdict(signature.id)).toBe('valid');

    expect(await statusOf(revoke(third, signature.id, 'account_compromised'))).toBe('revoked');
    expect(await rowsOf('signature_revocation', signature.id)).toMatchObject([
      { revoked_by: second.userId, second_approver_id: third.userId },
    ]);
  });

  it('is refused for a company that is not the signer’s, whatever right it holds', async () => {
    const signature = await approvedSignature();

    const contractor = await revoke(who.manager, signature.id, 'fraud_suspected');

    expect(contractor.statusCode, contractor.body).toBe(403);
    expect(await rowsOf('signature_revocation_request', signature.id)).toEqual([]);
  });

  it('is refused by the database in another company’s name, or in the signer’s', async () => {
    const signature = await approvedSignature();
    const colleague = await representative();
    const outsider = who.manager.organisationId;

    expect(await insertedAs(signature.signer_org_id, signature, colleague.userId)).toBe('inserted');
    expect(await insertedAs(signature.signer_org_id, signature, signature.signer_user_id)).toBe(
      '42501',
    );
    expect(await insertedAs(outsider, signature, who.manager.userId)).toBe('42501');
  });

  it('keeps a revocation as it was written', async () => {
    const signature = await approvedSignature();
    await revoke(await representative(), signature.id, 'fraud_suspected');

    for (const change of [
      `delete from signature_revocation_request where signature_event_id = $1`,
      `update signature_revocation_request set reason_code = 'signed_in_error' where signature_event_id = $1`,
    ]) {
      await expect(run(change, [signature.id])).rejects.toThrow(/append-only|not allowed|refused/i);
    }
  });
});
