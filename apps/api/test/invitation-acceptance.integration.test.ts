import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createVerifiedSignIn } from '../src/platform/auth/verified-sign-in.js';
import { definerViolations } from './support/definer-checks.js';
import {
  A,
  startTenancyDatabase,
  type TenancyDatabase,
  TENANT_A,
  TENANT_B,
} from './support/tenancy-database.js';
import { createFakeLogger } from './support/tenancy-fakes.js';
import { createUserService } from './support/user-linking.js';

const contextA = { tenantId: TENANT_A, actorUserId: A.user };
const ISSUER = 'https://idp.example.test/realms/pm';
const RECORD_ONLY_ORGANISATION = 'a9000000-0000-4000-8000-000000000009';
const HOURS_PER_DAY = 24;
const SECONDS_PER_HOUR = 3600;
const DAY_SECONDS = HOURS_PER_DAY * SECONDS_PER_HOUR;
const INVITATION_DAYS = 7;
const HTTP_UNPROCESSABLE = 422;
const HASH_HEX_LENGTH = 64;
const SECRET_LENGTH = 43;
const UNIFORM_REFUSAL = {
  rule: 'INVITATION_INVALID',
  status: HTTP_UNPROCESSABLE,
  message: 'The invitation is invalid, expired or already used.',
};

let fixture: TenancyDatabase;
let people = 0;

beforeAll(async () => {
  fixture = await startTenancyDatabase();
});

afterAll(async () => {
  await fixture.stop();
});

const service = (database = fixture.database) =>
  createUserService(database, createFakeLogger().logger);

/** A new person each time: an identity is global, so tests never share a subject or an address. */
function newPerson() {
  people += 1;
  const subject = `subject-${String(people)}`;
  const address = `person${String(people)}@example.test`;
  return { subject, address, signIn: signInAs(subject, address) };
}

function signInAs(subject: string, verifiedAddress: string | null) {
  return createVerifiedSignIn({ issuer: ISSUER, subject, verifiedAddress });
}

async function invite(address: string, organisationId = A.organisation) {
  const user = await service().createUser(contextA, { displayName: 'Invitee' });
  const issued = await service().inviteUser(contextA, user.id, { organisationId, address });
  return { user, ...issued };
}

async function rows(statement: string, values: readonly unknown[] = []) {
  return (await fixture.adminPool.query(statement, [...values])).rows as Record<string, unknown>[];
}

/** Everything an acceptance writes. A refused one leaves all of it as it was. */
async function written(userId: string) {
  return {
    identities: await rows('select subject from identity order by subject'),
    index: await rows('select identity_id, tenant_id from identity_tenant order by 1, 2'),
    user: await rows('select identity_id from users where id = $1', [userId]),
    used: await rows('select used_at from user_invitations where user_id = $1', [userId]),
  };
}

async function failureOf(attempt: Promise<unknown>): Promise<unknown> {
  try {
    await attempt;
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to fail');
}

async function expectRefusedAndNothingWritten(
  userId: string,
  attempt: () => Promise<unknown>,
): Promise<void> {
  const before = await written(userId);
  expect(await failureOf(attempt())).toMatchObject(UNIFORM_REFUSAL);
  expect(await written(userId)).toEqual(before);
}

describe('issuing an invitation', () => {
  it('stores a keyed hash of the address, the key and the organisation, and no address', async () => {
    const { address } = newPerson();
    const { user, expiresInSeconds } = await invite(address);

    const [row] = await rows('select * from user_invitations where user_id = $1', [user.id]);

    expect(expiresInSeconds).toBe(INVITATION_DAYS * DAY_SECONDS);
    expect(row).toMatchObject({ organisation_id: A.organisation });
    expect(row?.['email_key_id']).toEqual(expect.any(String));
    expect(row?.['email_hash']).toEqual(expect.any(String));
    expect(JSON.stringify(row)).not.toContain(address);
    const keys = await rows('select owner_org_id from person_data_key where subject_id = $1', [
      user.id,
    ]);
    expect(keys).toEqual([{ owner_org_id: A.organisation }]);
  });

  it('refuses an organisation whose people have no login', async () => {
    await rows(
      `insert into organisations (id, tenant_id, legal_name_en, party_types)
       values ($1, $2, 'Supplier', '{supplier}') on conflict (id) do nothing`,
      [RECORD_ONLY_ORGANISATION, TENANT_A],
    );

    const error = await failureOf(invite(newPerson().address, RECORD_ONLY_ORGANISATION));

    expect(error).toMatchObject({ rule: 'RECORD_ONLY_PARTICIPANT' });
  });

  it('refuses an organisation of another tenant', async () => {
    const [other] = await rows('select id from organisations where tenant_id = $1 limit 1', [
      TENANT_B,
    ]);

    const error = await failureOf(invite(newPerson().address, String(other?.['id'])));

    expect(error).toMatchObject({ rule: 'REFERENCE_INVALID' });
  });

  it('ends the earlier invitation when a new one is issued', async () => {
    const person = newPerson();
    const first = await invite(person.address);
    const second = await service().inviteUser(contextA, first.user.id, {
      organisationId: A.organisation,
      address: person.address,
    });

    await expectRefusedAndNothingWritten(first.user.id, () =>
      service().acceptInvitation(person.signIn, first.token),
    );
    await expect(service().acceptInvitation(person.signIn, second.token)).resolves.toMatchObject({
      id: first.user.id,
    });
  });
});

describe('accepting an invitation', () => {
  it('creates the identity, links the user, indexes the tenant and uses the invitation up', async () => {
    const person = newPerson();
    const { user, token } = await invite(person.address);

    const linked = await service().acceptInvitation(person.signIn, token);

    const [identity] = await rows('select identity_id from identity where subject = $1', [
      person.subject,
    ]);
    expect(linked).toMatchObject({ id: user.id, identityId: identity?.['identity_id'] });
    expect(
      await rows('select tenant_id from identity_tenant where identity_id = $1', [
        identity?.['identity_id'],
      ]),
    ).toEqual([{ tenant_id: TENANT_A }]);
    const [invitation] = await rows('select used_at from user_invitations where user_id = $1', [
      user.id,
    ]);
    expect(invitation?.['used_at']).not.toBeNull();
  });

  it('reads the address the way it was issued, whatever its case and spacing', async () => {
    const person = newPerson();
    const { token } = await invite(`  ${person.address.toUpperCase()} `);

    await expect(service().acceptInvitation(person.signIn, token)).resolves.toBeDefined();
  });

  it('refuses another verified address, and no verified address', async () => {
    const person = newPerson();
    const { user, token } = await invite(person.address);

    await expectRefusedAndNothingWritten(user.id, () =>
      service().acceptInvitation(signInAs(person.subject, newPerson().address), token),
    );
    await expectRefusedAndNothingWritten(user.id, () =>
      service().acceptInvitation(signInAs(person.subject, null), token),
    );
  });

  it('refuses an expired, a used and an unknown invitation in the same words', async () => {
    const person = newPerson();
    const expired = await invite(person.address);
    await rows(
      `update user_invitations set created_at = now() - interval '9 days',
              expires_at = now() - interval '1 day' where user_id = $1`,
      [expired.user.id],
    );
    const used = newPerson();
    const spent = await invite(used.address);
    await service().acceptInvitation(used.signIn, spent.token);

    const unknown = `${TENANT_A}.${'A'.repeat(SECRET_LENGTH)}`;
    const attempts = [expired.token, spent.token, unknown, 'garbage'].map(
      (token) => () => service().acceptInvitation(person.signIn, token),
    );
    await attempts.reduce(
      (earlier, attempt) =>
        earlier.then(() => expectRefusedAndNothingWritten(expired.user.id, attempt)),
      Promise.resolve(),
    );
  });

  it('refuses once the organisation has become one without logins', async () => {
    const organisationId = 'a9100000-0000-4000-8000-000000000009';
    await rows(
      `insert into organisations (id, tenant_id, legal_name_en, party_types)
       values ($1, $2, 'Turns record only', '{main_contractor}')`,
      [organisationId, TENANT_A],
    );
    const person = newPerson();
    const { user, token } = await invite(person.address, organisationId);
    await rows(`update organisations set party_types = '{supplier}' where id = $1`, [
      organisationId,
    ]);

    await expectRefusedAndNothingWritten(user.id, () =>
      service().acceptInvitation(person.signIn, token),
    );
  });

  it('refuses a user who has a login already, and one identity for two users of a tenant', async () => {
    const person = newPerson();
    const first = await invite(person.address);
    await service().acceptInvitation(person.signIn, first.token);
    const second = await invite(person.address);

    await expectRefusedAndNothingWritten(second.user.id, () =>
      service().acceptInvitation(person.signIn, second.token),
    );
  });

  it('lets exactly one of two simultaneous sign-ins with one address accept', async () => {
    const person = newPerson();
    const { token } = await invite(person.address);
    const twin = signInAs(newPerson().subject, person.address);
    const concurrent = service(fixture.concurrentDatabase);

    const outcomes = await Promise.allSettled([
      concurrent.acceptInvitation(person.signIn, token),
      concurrent.acceptInvitation(twin, token),
    ]);

    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(['fulfilled', 'rejected']);
    const identities = await rows('select 1 from identity where subject = any($1)', [
      [person.subject, twin.subject],
    ]);
    // The loser's identity was rolled back with the rest of its attempt.
    expect(identities).toHaveLength(1);
  });
});

describe('previewing an invitation', () => {
  it('names the tenant and the organisation that invite, and uses nothing up', async () => {
    const person = newPerson();
    const { token } = await invite(person.address);

    await expect(service().previewInvitation(token)).resolves.toEqual({
      tenantName: 'Tenant A',
      organisationName: 'A Contracting',
    });
    await expect(service().acceptInvitation(person.signIn, token)).resolves.toBeDefined();
  });

  it('refuses a used and an unknown token in the same words', async () => {
    const person = newPerson();
    const { token } = await invite(person.address);
    await service().acceptInvitation(person.signIn, token);

    expect(await failureOf(service().previewInvitation(token))).toMatchObject(UNIFORM_REFUSAL);
    expect(await failureOf(service().previewInvitation('garbage'))).toMatchObject({
      ...UNIFORM_REFUSAL,
      refusalReason: 'malformed_token',
    });
  });

  it('accepts the reference a login transaction carries, without the token', async () => {
    const person = newPerson();
    const { token } = await invite(person.address);
    const reference = service().invitationRef(token);

    expect(JSON.stringify(reference)).not.toContain(token.slice(token.indexOf('.') + 1));
    await expect(service().acceptInvitation(person.signIn, reference)).resolves.toBeDefined();
  });
});

describe('identity_for_invitation', () => {
  const SIGNATURE = 'identity_for_invitation(text, text, text, text)';

  it('follows the definer rules and belongs to pm_identity', async () => {
    expect(await definerViolations(fixture.adminPool, SIGNATURE, 'pm_identity')).toEqual([]);
  });

  it('creates no identity without a live invitation for that address', async () => {
    const before = await rows('select subject from identity order by subject');

    const result = await fixture.database.withTenant(TENANT_A, (tx) =>
      tx.execute(
        sql`select * from identity_for_invitation(${ISSUER}, 'nobody', ${'0'.repeat(HASH_HEX_LENGTH)}, ${'0'.repeat(HASH_HEX_LENGTH)})`,
      ),
    );

    expect(result.rows).toEqual([
      { v_identity: null, v_user: null, v_refusal: 'no_live_invitation' },
    ]);
    expect(await rows('select subject from identity order by subject')).toEqual(before);
  });
});
