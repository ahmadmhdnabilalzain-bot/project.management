/**
 * The signature of an approved variation is revoked only by two people of the signer's company, and
 * the database itself refuses a revocation in another name or by the signer.
 */
import { randomBytes } from 'node:crypto';
import type { SignatureRevocation, SignatureVerification } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  bothAtOnce,
  insertedAs,
  requestRow,
  revocationRow,
  type RevokedSignature,
} from './support/revocation-writes.js';
import { seatsOn } from './support/seats.js';
import {
  BASE,
  database,
  call,
  fixture,
  PROJECT,
  run,
  TENANT,
  useVariationWorld,
  who,
  signInWithSecondFactor,
} from './support/variation-session.js';
import { deliverRevocationNotices } from './support/revocation-notices.js';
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

interface Signature extends RevokedSignature {
  readonly signer_user_id: string;
  readonly signer_org_id: string;
}

async function approvedSignature(): Promise<Signature> {
  const variation = await awaitingOwner();
  await signed(variation, 'approved', 'approve_record');
  const { rows } = await run(
    `select id, tenant_id, project_id, record_type, record_id, signer_user_id, signer_org_id
       from signature_event where record_id = $1`,
    [variation.id],
  );
  return rows[0] as Signature;
}

/** One sign-in by second factor for each person, shared by requests made at the same time. */
const raised = new Map<typeof who.director, Promise<void>>();

/** As a person does it: revoking asks for the second factor, as signing does. */
const revoke = async (person: typeof who.director, signatureId: string, reasonCode: string) => {
  const signedIn = raised.get(person) ?? signInWithSecondFactor(person);
  raised.set(person, signedIn);
  await signedIn;
  return call(person, 'POST', `${BASE}/signatures/${signatureId}/revoke`, { body: { reasonCode } });
};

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

    // The other contracting company hears of it; nobody who may not read the approval does.
    await deliverRevocationNotices(database, {
      tenantId: signature.tenant_id,
      projectId: signature.project_id,
      run,
    });

    const { rows } = await run(
      `select recipient_user_id as id from notification
        where type_key = 'signature.revoked' and record_id = $1`,
      [signature.record_id],
    );
    const told = new Set((rows as { id: string }[]).map((row) => row.id));
    const names = (Object.keys(who) as (keyof typeof who)[]).filter((name) =>
      told.has(who[name].userId),
    );
    // Who sent it and who assessed it. Not the developer, whose own signature it was.
    expect(names.sort()).toEqual(['consultantQs', 'surveyor']);
    expect(told.size).toBe(names.length);
    for (const name of names) {
      const shown = await call(who[name], 'GET', `${BASE}/variations/${signature.record_id}`);
      expect(shown.statusCode, `${name} reads what it is told of`).toBe(200);
    }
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
    const colleague = (await representative()).userId;
    const another = (await representative()).userId;
    const signer = signature.signer_user_id;
    const own = signature.signer_org_id;
    const other = who.manager.organisationId;
    const { rows } = await run(`select kid from signature_key where tenant_id = $1 limit 1`, [
      TENANT,
    ]);
    const sealKid = (rows[0] as { kid: string }).kid;
    const ask = (scope: string, by: string, organisationId = scope) =>
      insertedAs(
        fixture.adminPool,
        scope,
        'signature_revocation_request',
        requestRow(signature, { by, organisationId }),
      );
    const write = (scope: string, by: string, second: string | null, organisationId = scope) =>
      insertedAs(
        fixture.adminPool,
        scope,
        'signature_revocation',
        revocationRow(signature, { by, organisationId, second, sealKid }),
      );

    expect(await ask(own, colleague)).toBe('inserted');
    expect(await ask(own, signer)).toBe('42501');
    expect(await ask(other, who.manager.userId)).toBe('42501');
    expect(await ask(own, colleague, other)).toBe('42501');

    expect(await write(own, colleague, another)).toBe('inserted');
    expect(await write(own, signer, colleague)).toBe('42501');
    expect(await write(own, colleague, signer)).toBe('42501');
    // A variation carries an amount: the second person is there, and is not the first.
    expect(await write(own, colleague, null)).toBe('23514');
    expect(await write(own, colleague, colleague)).toBe('23514');
    expect(await write(other, who.manager.userId, null)).toBe('42501');
    expect(await write(own, colleague, null, other)).toBe('42501');
  });

  it.each([
    ['two people of the signer’s company', 2, 'revoked'],
    ['one person twice', 1, 'awaiting_second_person'],
  ])('takes %s asking at the same time one after the other', async (_who, people, last) => {
    const signature = await approvedSignature();
    const first = await representative();
    const second = people === 2 ? await representative() : first;
    const ask = (person: typeof first) => () =>
      statusOf(revoke(person, signature.id, 'fraud_suspected'));

    const answers = await bothAtOnce(
      fixture.adminPool,
      'signature_revocation_request',
      ask(first),
      ask(second),
    );

    expect(answers.sort()).toEqual(['awaiting_second_person', last].sort());
    expect(await rowsOf('signature_revocation_request', signature.id)).toHaveLength(1);
    expect(await rowsOf('signature_revocation', signature.id)).toHaveLength(people - 1);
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
