import { describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../../test/support/create-stub.js';
import {
  context,
  createFakeDatabase,
  createFakeLogger,
  foreignKeyViolation,
  ID_1,
  ID_2,
  organisationFixture,
  uniqueViolation,
  userFixture,
} from '../../../../test/support/tenancy-fakes.js';
import { createVerifiedPrincipal } from '../../../platform/auth/verified-principal.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import { HTTP_CONFLICT, TenancyNotFoundError } from '../domain/tenancy.errors.js';
import type { OrganisationRepository } from '../repositories/organisation.repository.js';
import type { UserInvitationRepository } from '../repositories/user-invitation.repository.js';
import type { UserRepository } from '../repositories/user.repository.js';
import { InvitationTokens } from './invitation-tokens.js';
import { UserService } from './user.service.js';

function setup(
  users: Parameters<typeof createStub<UserRepository>>[0],
  organisations: Parameters<typeof createStub<OrganisationRepository>>[0] = {},
  invitations: Parameters<typeof createStub<UserInvitationRepository>>[0] = {},
) {
  const { database, tenants } = createFakeDatabase();
  const { logger, info } = createFakeLogger();
  const tokens = new InvitationTokens();
  const service = new UserService(
    database,
    createStub<UserRepository>(users),
    createStub<OrganisationRepository>(organisations),
    createStub<UserInvitationRepository>(invitations),
    tokens,
    logger,
  );
  return { service, info, tokens, tenants };
}

const IDENTITY = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const HTTP_UNPROCESSABLE = 422;
const HTTP_BAD_REQUEST = 400;

describe('UserService.createUser', () => {
  it('creates an unlinked user and never touches the global login index', async () => {
    const registerIdentity = vi.fn();
    const linkIdentity = vi.fn();
    const insertUser = vi.fn().mockResolvedValue(userFixture());
    const { service } = setup({ insertUser, registerIdentity, linkIdentity });

    await expect(service.createUser(context, { displayName: 'Sara' })).resolves.toBeDefined();

    expect(registerIdentity).not.toHaveBeenCalled();
    expect(linkIdentity).not.toHaveBeenCalled();
    expect(insertUser).toHaveBeenCalledWith(expect.anything(), context.tenantId, {
      displayName: 'Sara',
      locale: 'en',
      mobile: null,
    });
  });

  it.each([IDENTITY, IDENTITY.toUpperCase(), null, 'kc-1'])(
    'refuses a caller-supplied identityId (%s) with a validation error, before any write',
    async (identityId) => {
      const insertUser = vi.fn();
      const registerIdentity = vi.fn();
      const { service } = setup({ insertUser, registerIdentity });

      const failure = await service
        .createUser(context, { displayName: 'Sara', identityId })
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(RequestValidationError);
      expect(failure).toMatchObject({
        code: 'VALIDATION_FAILED',
        status: HTTP_BAD_REQUEST,
      });
      expect(insertUser).not.toHaveBeenCalled();
      expect(registerIdentity).not.toHaveBeenCalled();
    },
  );

  it('creates a user without logging personal data', async () => {
    const insertUser = vi.fn().mockResolvedValue(
      userFixture({
        displayName: 'Sara Al Mansoori',
        mobile: '+971500000000',
      }),
    );
    const { service, info } = setup({ insertUser });

    await service.createUser(context, {
      displayName: 'Sara Al Mansoori',
      mobile: '+971500000000',
    });

    const logged = JSON.stringify(info.mock.calls);
    expect(logged).not.toContain('Sara');
    expect(logged).not.toContain('+971');
  });

  it('rejects an invalid locale', async () => {
    const { service } = setup({});

    await expect(
      service.createUser(context, { displayName: 'Sara', locale: 'fr' }),
    ).rejects.toBeInstanceOf(RequestValidationError);
  });

  it('lets database failures propagate untouched', async () => {
    const failure = new Error('connection reset');
    const { service } = setup({ insertUser: () => Promise.reject(failure) });

    await expect(service.createUser(context, { displayName: 'Sara' })).rejects.toBe(failure);
  });
});

describe('UserService.inviteUser', () => {
  it('stores only the hash of the token it returns, bound to the user and tenant', async () => {
    const insert = vi.fn().mockResolvedValue(undefined);
    const { service, tokens } = setup(
      { findUserById: () => Promise.resolve(userFixture()) },
      {},
      { insert },
    );

    const issued = await service.inviteUser(context, ID_2);

    const stored = insert.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(stored).toMatchObject({ tenantId: context.tenantId, userId: ID_2 });
    expect(stored['tokenHash']).toBe(tokens.parse(issued.token).tokenHash);
    expect(JSON.stringify(stored)).not.toContain(issued.token);
    expect(issued.token.startsWith(`${context.tenantId}.`)).toBe(true);
  });

  it('reports an unknown user (path id) as not found', async () => {
    const { service } = setup({
      findUserById: () => Promise.resolve(undefined),
    });

    await expect(service.inviteUser(context, ID_2)).rejects.toBeInstanceOf(TenancyNotFoundError);
  });

  it('refuses a user that already has an identity (409)', async () => {
    const insert = vi.fn();
    const { service } = setup(
      {
        findUserById: () => Promise.resolve(userFixture({ identityId: IDENTITY })),
      },
      {},
      { insert },
    );

    await expect(service.inviteUser(context, ID_2)).rejects.toMatchObject({
      rule: 'DUPLICATE',
      status: HTTP_CONFLICT,
    });
    expect(insert).not.toHaveBeenCalled();
  });
});

describe('UserService.acceptInvitation', () => {
  const principal = createVerifiedPrincipal(IDENTITY);
  const issued = new InvitationTokens().issue(context.tenantId);

  it('consumes the token, links the verified subject and registers it, in that order, in one transaction', async () => {
    const calls: string[] = [];
    const { service, tenants } = setup(
      {
        linkIdentity: (_tx: unknown, userId: string, identity: string) => {
          calls.push(`link:${userId}:${identity}`);
          return Promise.resolve(userFixture({ identityId: identity }));
        },
        registerIdentity: (_tx: unknown, identity: string) => {
          calls.push(`register:${identity}`);
          return Promise.resolve();
        },
      },
      {},
      {
        consume: (_tx: unknown, hash: string) => {
          calls.push(`consume:${hash === issued.tokenHash ? 'ok' : 'wrong-hash'}`);
          return Promise.resolve(ID_2);
        },
      },
    );

    await service.acceptInvitation(principal, issued.token);

    expect(calls).toEqual(['consume:ok', `link:${ID_2}:${IDENTITY}`, `register:${IDENTITY}`]);
    expect(tenants).toEqual([context.tenantId]);
  });

  it('takes the identity from the verified principal, never from the token or the user row', async () => {
    const registerIdentity = vi.fn().mockResolvedValue(undefined);
    const linkIdentity = vi.fn().mockResolvedValue(userFixture({ identityId: IDENTITY }));
    const { service } = setup(
      { linkIdentity, registerIdentity },
      {},
      { consume: () => Promise.resolve(ID_2) },
    );

    await service.acceptInvitation(createVerifiedPrincipal(IDENTITY.toUpperCase()), issued.token);

    expect(linkIdentity).toHaveBeenCalledExactlyOnceWith(expect.anything(), ID_2, IDENTITY);
    expect(registerIdentity).toHaveBeenCalledExactlyOnceWith(expect.anything(), IDENTITY);
  });

  it('refuses a used, expired or unknown token (nothing to consume) with one uniform 422 and links nothing', async () => {
    const registerIdentity = vi.fn();
    const linkIdentity = vi.fn();
    const { service } = setup(
      { registerIdentity, linkIdentity },
      {},
      { consume: () => Promise.resolve(undefined) },
    );

    await expect(service.acceptInvitation(principal, issued.token)).rejects.toMatchObject({
      rule: 'INVITATION_INVALID',
      status: HTTP_UNPROCESSABLE,
    });
    expect(linkIdentity).not.toHaveBeenCalled();
    expect(registerIdentity).not.toHaveBeenCalled();
  });

  it.each(['', 'nope', `${context.tenantId}.short`])(
    'refuses a malformed token %j the same way, without touching the database',
    async (token) => {
      const consume = vi.fn();
      const { service, tenants } = setup({}, {}, { consume });

      await expect(service.acceptInvitation(principal, token)).rejects.toMatchObject({
        rule: 'INVITATION_INVALID',
      });
      expect(consume).not.toHaveBeenCalled();
      expect(tenants).toEqual([]);
    },
  );

  it("opens the transaction for the tenant named in the token, so another tenant's row stays invisible", async () => {
    const other = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const foreign = new InvitationTokens().issue(other);
    const { service, tenants } = setup({}, {}, { consume: () => Promise.resolve(undefined) });

    await service.acceptInvitation(principal, foreign.token).catch(() => undefined);

    expect(tenants).toEqual([other]);
  });

  it('refuses an invited user that is already linked (409) and registers nothing', async () => {
    const registerIdentity = vi.fn();
    const { service } = setup(
      { linkIdentity: () => Promise.resolve(undefined), registerIdentity },
      {},
      { consume: () => Promise.resolve(ID_2) },
    );

    await expect(service.acceptInvitation(principal, issued.token)).rejects.toMatchObject({
      rule: 'DUPLICATE',
      status: HTTP_CONFLICT,
    });
    expect(registerIdentity).not.toHaveBeenCalled();
  });

  it('turns an identity already used by another user of the tenant into DUPLICATE (409)', async () => {
    const { service } = setup(
      {
        linkIdentity: () => Promise.reject(uniqueViolation('users_tenant_id_identity_id_unique')),
      },
      {},
      { consume: () => Promise.resolve(ID_2) },
    );

    await expect(service.acceptInvitation(principal, issued.token)).rejects.toMatchObject({
      rule: 'DUPLICATE',
    });
  });
});

describe('UserService.removeUser', () => {
  it('soft-deletes, then drops the old identity from the index', async () => {
    const calls: string[] = [];
    const { service } = setup({
      findUserById: () => Promise.resolve(userFixture({ identityId: IDENTITY })),
      softDelete: () => {
        calls.push('delete');
        return Promise.resolve(userFixture());
      },
      unregisterIdentity: (_tx: unknown, identity: string) => {
        calls.push(`unregister:${identity}`);
        return Promise.resolve();
      },
    });

    await service.removeUser(context, ID_2);

    expect(calls).toEqual(['delete', `unregister:${IDENTITY}`]);
  });

  it('leaves the index alone for a user that never signed in', async () => {
    const { service } = setup({
      findUserById: () => Promise.resolve(userFixture()),
      softDelete: () => Promise.resolve(userFixture()),
    });

    await expect(service.removeUser(context, ID_2)).resolves.toBeUndefined();
  });

  it('reports an unknown user as not found', async () => {
    const { service } = setup({ findUserById: () => Promise.resolve(undefined) });

    await expect(service.removeUser(context, ID_2)).rejects.toBeInstanceOf(TenancyNotFoundError);
  });
});

describe('UserService.tenantsForIdentity', () => {
  it('asks the login index through the repository and returns tenant ids only', async () => {
    const tenantsForIdentity = vi.fn().mockResolvedValue(['t1', 't2']);
    const { service } = setup({ tenantsForIdentity });

    await expect(service.tenantsForIdentity(IDENTITY.toUpperCase())).resolves.toEqual(['t1', 't2']);
    expect(tenantsForIdentity).toHaveBeenCalledWith(expect.anything(), IDENTITY);
  });
});

describe('UserService.getUser', () => {
  it('reports a missing user as not found', async () => {
    const { service } = setup({ findUserById: () => Promise.resolve(undefined) });

    await expect(service.getUser(context, ID_2)).rejects.toBeInstanceOf(TenancyNotFoundError);
  });
});

describe('UserService.addMembership', () => {
  const input = { userId: ID_2, organisationId: ID_1 };

  it('reports an unknown user as REFERENCE_INVALID (422): the id is in the body', async () => {
    const { service } = setup({ findUserById: () => Promise.resolve(undefined) });

    await expect(service.addMembership(context, input)).rejects.toMatchObject({
      rule: 'REFERENCE_INVALID',
      status: HTTP_UNPROCESSABLE,
    });
  });

  it('requires the organisation to exist', async () => {
    const { service } = setup(
      { findUserById: () => Promise.resolve(userFixture()) },
      { findById: () => Promise.resolve(undefined) },
    );

    await expect(service.addMembership(context, input)).rejects.toMatchObject({
      rule: 'REFERENCE_INVALID',
      status: HTTP_UNPROCESSABLE,
    });
  });

  it.each(['memberships_user_fk', 'memberships_organisation_fk'])(
    'maps a concurrent delete (FK %s) to REFERENCE_INVALID',
    async (constraint) => {
      const { service } = setup(
        {
          findUserById: () => Promise.resolve(userFixture()),
          insertMembership: () => Promise.reject(foreignKeyViolation(constraint)),
        },
        { findById: () => Promise.resolve(organisationFixture()) },
      );

      await expect(service.addMembership(context, input)).rejects.toMatchObject({
        rule: 'REFERENCE_INVALID',
        status: HTTP_UNPROCESSABLE,
      });
    },
  );

  it('does not translate a foreign-key violation of another constraint', async () => {
    const other = foreignKeyViolation('memberships_created_by_fk');
    const { service } = setup(
      {
        findUserById: () => Promise.resolve(userFixture()),
        insertMembership: () => Promise.reject(other),
      },
      { findById: () => Promise.resolve(organisationFixture()) },
    );

    await expect(service.addMembership(context, input)).rejects.toBe(other);
  });

  it('links an existing user and organisation', async () => {
    const insertMembership = vi
      .fn()
      .mockResolvedValue({ id: ID_1, userId: ID_2, organisationId: ID_1 });
    const { service } = setup(
      { findUserById: () => Promise.resolve(userFixture()), insertMembership },
      { findById: () => Promise.resolve(organisationFixture()) },
    );

    await service.addMembership(context, { ...input, jobTitle: 'Site Engineer' });

    expect(insertMembership).toHaveBeenCalledWith(
      expect.anything(),
      context.tenantId,
      context.actorUserId,
      {
        ...input,
        jobTitle: 'Site Engineer',
      },
    );
  });

  it('turns a repeated link into DUPLICATE (409)', async () => {
    const { service } = setup(
      {
        findUserById: () => Promise.resolve(userFixture()),
        insertMembership: () =>
          Promise.reject(uniqueViolation('memberships_user_organisation_unique')),
      },
      { findById: () => Promise.resolve(organisationFixture()) },
    );

    await expect(service.addMembership(context, input)).rejects.toMatchObject({
      rule: 'DUPLICATE',
      code: 'CONFLICT',
      status: HTTP_CONFLICT,
    });
  });
});
