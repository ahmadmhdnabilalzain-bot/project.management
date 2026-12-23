import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RequestValidationError } from '../src/platform/errors/request-validation.error.js';
import type { Database } from '../src/platform/database/database.js';
import {
  A,
  B,
  startTenancyDatabase,
  type TenancyDatabase,
  TENANT_A,
  TENANT_B,
} from './support/tenancy-database.js';
import { createFakeLogger } from './support/tenancy-fakes.js';
import { UserRepository } from '../src/modules/tenancy/repositories/user.repository.js';
import { createGate, settlesWithin } from './support/races.js';
import { createUserService } from './support/user-linking.js';
import { createVerifiedSignIn } from '../src/platform/auth/verified-sign-in.js';

const contextA = { tenantId: TENANT_A, actorUserId: A.user };
const contextB = { tenantId: TENANT_B, actorUserId: B.user };
const HTTP_UNPROCESSABLE = 422;
const HTTP_CONFLICT = 409;
const HTTP_BAD_REQUEST = 400;
const HASH_HEX_LENGTH = 64;
const SECRET_LENGTH = 43;
const IDENTITY_DIGITS = 12;
const HTTP_NOT_FOUND = 404;

/** One identity per test: the index is shared state, so tests never reuse a subject. */
let nextIdentity = 0;
const newIdentity = (): string => {
  nextIdentity += 1;
  return `f0f0f0f0-0000-4000-8000-${String(nextIdentity).padStart(IDENTITY_DIGITS, '0')}`;
};

let fixture: TenancyDatabase;
let database: Database;
let adminPool: TenancyDatabase['adminPool'];

beforeAll(async () => {
  fixture = await startTenancyDatabase();
  ({ database, adminPool } = fixture);
});

afterAll(async () => {
  await fixture.stop();
});

const service = (db: Database = database) => createUserService(db, createFakeLogger().logger);

const addressOf = (userId: string) => `${userId}@example.test`;

const inviteUser = (context: typeof contextA, userId: string) =>
  service().inviteUser(context, userId, {
    organisationId: context === contextA ? A.organisation : B.organisation,
    address: addressOf(userId),
  });

/** The holder of `subject` signs in with the address the user was invited at. */
const accept = (userId: string, subject: string, token: string, db: Database = database) =>
  service(db).acceptInvitation(
    createVerifiedSignIn({
      issuer: 'https://idp.example.test/realms/pm',
      subject,
      verifiedAddress: addressOf(userId),
    }),
    token,
  );

async function identityOf(subject: string): Promise<string> {
  const { rows } = await adminPool.query<{ identity_id: string }>(
    'select identity_id from identity where subject = $1',
    [subject],
  );
  return rows[0]?.identity_id ?? '';
}

/** Every (identity, tenant) pair in the login index. Read as the superuser: the runtime role has no access to the table. */
async function indexRows(): Promise<string[]> {
  const { rows } = await adminPool.query<{ identity_id: string; tenant_id: string }>(
    'select identity_id, tenant_id from identity_tenant order by identity_id, tenant_id',
  );
  return rows.map((row) => `${row.identity_id}:${row.tenant_id}`);
}

async function failureOf(attempt: Promise<unknown>): Promise<unknown> {
  try {
    await attempt;
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to fail');
}

describe('createUser takes no identity', () => {
  it('refuses identityId in the body with a 400 VALIDATION_FAILED and writes nothing', async () => {
    const before = { users: await countUsers(), index: await indexRows() };

    const error = await failureOf(
      service().createUser(contextA, { displayName: 'Poisoner', identityId: newIdentity() }),
    );

    expect(error).toBeInstanceOf(RequestValidationError);
    expect(error).toMatchObject({ code: 'VALIDATION_FAILED', status: HTTP_BAD_REQUEST });
    expect({ users: await countUsers(), index: await indexRows() }).toEqual(before);
  });

  it('creates users unlinked: no identity, no index row', async () => {
    const before = await indexRows();

    const user = await service().createUser(contextA, { displayName: 'Unlinked' });

    expect(user.identityId).toBeNull();
    expect(await indexRows()).toEqual(before);
  });
});

async function countUsers(): Promise<number> {
  const { rows } = await adminPool.query<{ n: string }>('select count(*)::text as n from users');
  return Number(rows[0]?.n);
}

describe('acceptInvitation', () => {
  it('links the verified subject, marks the invitation used, and writes the index row for that subject only', async () => {
    const subject = newIdentity();
    const user = await service().createUser(contextA, { displayName: 'Holder' });
    const { token } = await inviteUser(contextA, user.id);
    const before = await indexRows();

    const linked = await accept(user.id, subject, token);

    const identityId = await identityOf(subject);
    expect(linked).toMatchObject({ id: user.id, identityId, tenantId: TENANT_A });
    expect(await indexRows()).toEqual([...before, `${identityId}:${TENANT_A}`].sort());
    const invitation = await adminPool.query<{ used_at: Date | null }>(
      'select used_at from user_invitations where user_id = $1',
      [user.id],
    );
    expect(invitation.rows[0]?.used_at).not.toBeNull();
  });

  it('stores only the SHA-256 of the secret: the raw token is nowhere in the database', async () => {
    const user = await service().createUser(contextA, { displayName: 'Hash' });
    const { token } = await inviteUser(contextA, user.id);
    const secret = token.slice(token.indexOf('.') + 1);

    const { rows } = await adminPool.query<{ token_hash: string; leaked: string }>(
      `select token_hash, (token_hash = $2 or token_hash = $3)::text as leaked
         from user_invitations where user_id = $1`,
      [user.id, token, secret],
    );

    expect(secret).toHaveLength(SECRET_LENGTH);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.token_hash).toHaveLength(HASH_HEX_LENGTH);
    expect(rows[0]?.token_hash).toBe(createHash('sha256').update(secret).digest('hex'));
    expect(rows[0]?.leaked).toBe('false');
  });

  it('is single-use: a second redemption of the same token is refused and links and indexes nothing', async () => {
    const first = newIdentity();
    const second = newIdentity();
    const user = await service().createUser(contextA, { displayName: 'Once' });
    const { token } = await inviteUser(contextA, user.id);
    await accept(user.id, first, token);
    const before = await indexRows();

    const error = await failureOf(accept(user.id, second, token));

    expect(error).toMatchObject({ rule: 'INVITATION_INVALID', status: HTTP_UNPROCESSABLE });
    expect(await indexRows()).toEqual(before);
    const row = await adminPool.query<{ identity_id: string }>(
      'select identity_id from users where id = $1',
      [user.id],
    );
    expect(row.rows[0]?.identity_id).toBe(await identityOf(first));
  });

  it('refuses an expired token and links nothing', async () => {
    const subject = newIdentity();
    const user = await service().createUser(contextA, { displayName: 'Late' });
    const { token } = await inviteUser(contextA, user.id);
    await adminPool.query(
      `update user_invitations
          set created_at = now() - interval '2 days', expires_at = now() - interval '1 day'
        where user_id = $1`,
      [user.id],
    );
    const before = await indexRows();

    const error = await failureOf(accept(user.id, subject, token));

    expect(error).toMatchObject({ rule: 'INVITATION_INVALID', status: HTTP_UNPROCESSABLE });
    expect(await indexRows()).toEqual(before);
    const row = await adminPool.query<{ identity_id: string | null }>(
      'select identity_id from users where id = $1',
      [user.id],
    );
    expect(row.rows[0]?.identity_id).toBeNull();
  });

  it('refuses a token of another tenant presented under this tenant, without burning it', async () => {
    const subject = newIdentity();
    const user = await service().createUser(contextB, { displayName: 'Foreign' });
    const { token } = await inviteUser(contextB, user.id);
    const secret = token.slice(token.indexOf('.') + 1);
    const retargeted = `${TENANT_A}.${secret}`;
    const before = await indexRows();

    const error = await failureOf(accept(user.id, subject, retargeted));

    expect(error).toMatchObject({ rule: 'INVITATION_INVALID', status: HTTP_UNPROCESSABLE });
    expect(await indexRows()).toEqual(before);
    // The genuine holder can still redeem it under its own tenant.
    await expect(accept(user.id, subject, token)).resolves.toMatchObject({ tenantId: TENANT_B });
    expect(await indexRows()).toContain(`${await identityOf(subject)}:${TENANT_B}`);
  });

  it('gives the same answer for a malformed, unknown, used and expired token', async () => {
    const unknown = `${TENANT_A}.${'A'.repeat(SECRET_LENGTH)}`;
    const redeemer = await service().createUser(contextA, { displayName: 'Used' });
    const used = (await inviteUser(contextA, redeemer.id)).token;
    await accept(redeemer.id, newIdentity(), used);
    const sleeper = await service().createUser(contextA, { displayName: 'Expired' });
    const expired = (await inviteUser(contextA, sleeper.id)).token;
    await adminPool.query(
      `update user_invitations
          set created_at = now() - interval '2 days', expires_at = now() - interval '1 day'
        where user_id = $1`,
      [sleeper.id],
    );

    const errors = await Promise.all(
      [
        [A.user, 'garbage'],
        [A.user, unknown],
        [redeemer.id, used],
        [sleeper.id, expired],
      ].map(([userId = '', token = '']) => failureOf(accept(userId, newIdentity(), token))),
    );

    expect(errors).toHaveLength(4);
    errors.forEach((error) => {
      expect(error).toMatchObject({
        rule: 'INVITATION_INVALID',
        status: HTTP_UNPROCESSABLE,
        message: 'The invitation is invalid, expired or already used.',
      });
    });
  });

  it('refuses a user that was linked meanwhile, rolls the whole redemption back, and keeps the invitation unused', async () => {
    const late = newIdentity();
    const user = await service().createUser(contextA, { displayName: 'Twice' });
    const { token } = await inviteUser(contextA, user.id);
    await adminPool.query('update users set identity_id = gen_random_uuid() where id = $1', [
      user.id,
    ]);
    const before = await indexRows();

    const error = await failureOf(accept(user.id, late, token));

    expect(error).toMatchObject({ rule: 'INVITATION_INVALID', status: HTTP_UNPROCESSABLE });
    expect(await indexRows()).toEqual(before);
    expect(await identityOf(late)).toBe('');
    const used = await adminPool.query<{ used: number }>(
      'select count(used_at)::int as used from user_invitations where user_id = $1',
      [user.id],
    );
    expect(used.rows[0]?.used).toBe(0);
  });

  it('two simultaneous redemptions of one token: exactly one wins, the other is refused', async () => {
    const [one, two] = [newIdentity(), newIdentity()];
    const user = await service().createUser(contextA, { displayName: 'Race' });
    const { token } = await inviteUser(contextA, user.id);
    const concurrent = fixture.concurrentDatabase;

    const outcomes = await Promise.allSettled([
      accept(user.id, one, token, concurrent),
      accept(user.id, two, token, concurrent),
    ]);

    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(['fulfilled', 'rejected']);
    const winner = await adminPool.query<{ identity_id: string }>(
      'select identity_id from users where id = $1',
      [user.id],
    );
    const identities = [await identityOf(one), await identityOf(two)].filter((id) => id !== '');
    expect(identities).toEqual([winner.rows[0]?.identity_id]);
    expect((await indexRows()).filter((row) => row.startsWith(identities[0] ?? ''))).toHaveLength(
      1,
    );
  });
});

describe('inviteUser', () => {
  it('reports an unknown or other-tenant user (path id) as 404 NOT_FOUND', async () => {
    const error = await failureOf(inviteUser(contextA, B.otherUser));

    expect(error).toMatchObject({ code: 'NOT_FOUND', status: HTTP_NOT_FOUND });
  });

  it('refuses a user that already has an identity (409)', async () => {
    const error = await failureOf(inviteUser(contextA, A.user));

    expect(error).toMatchObject({ rule: 'DUPLICATE', status: HTTP_CONFLICT });
  });

  it('keeps invitations private to their tenant: the runtime role sees only its own', async () => {
    const user = await service().createUser(contextA, { displayName: 'Private' });
    await inviteUser(contextA, user.id);

    const asB = await database.withTenant(TENANT_B, (tx) =>
      tx.execute(sql`select user_id from user_invitations where user_id = ${user.id}`),
    );
    const asA = await database.withTenant(TENANT_A, (tx) =>
      tx.execute(sql`select user_id from user_invitations where user_id = ${user.id}`),
    );

    expect(asB.rows).toEqual([]);
    expect(asA.rows).toHaveLength(1);
  });
});

describe('removeUser against a concurrent acceptance', () => {
  const BLOCKED_PROBE_MS = 400;

  /** Pauses `removeUser` right after it has read (and, if it locks, locked) the user. */
  class PausedUserRepository extends UserRepository {
    constructor(private readonly pause: () => Promise<void>) {
      super();
    }

    override async lockUserById(
      ...args: Parameters<UserRepository['lockUserById']>
    ): Promise<Awaited<ReturnType<UserRepository['lockUserById']>>> {
      const user = await super.lockUserById(...args);
      await this.pause();
      return user;
    }
  }

  it('locks the user row: a concurrent acceptance waits, and no stale login index row survives', async () => {
    const subject = newIdentity();
    const user = await service().createUser(contextA, { displayName: 'Leaver' });
    const { token } = await inviteUser(contextA, user.id);
    const gate = createGate();
    const remover = createUserService(fixture.concurrentDatabase, createFakeLogger().logger, {
      users: new PausedUserRepository(gate.hold),
    });
    const removal = remover.removeUser(contextA, user.id);
    await gate.reached;

    const acceptance = accept(user.id, subject, token, fixture.concurrentDatabase);
    const state = await settlesWithin(acceptance, BLOCKED_PROBE_MS);
    gate.release();
    const [removed, accepted] = await Promise.allSettled([removal, acceptance]);

    expect(state).toBe('blocked');
    expect(removed.status).toBe('fulfilled');
    expect(accepted.status).toBe('rejected');
    expect(await identityOf(subject)).toBe('');
  });
});
