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
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import { HTTP_CONFLICT, TenancyNotFoundError } from '../domain/tenancy.errors.js';
import type { OrganisationRepository } from '../repositories/organisation.repository.js';
import type { UserRepository } from '../repositories/user.repository.js';
import { UserService } from './user.service.js';

function setup(
  users: Parameters<typeof createStub<UserRepository>>[0],
  organisations: Parameters<typeof createStub<OrganisationRepository>>[0] = {},
) {
  const { database } = createFakeDatabase();
  const { logger, info } = createFakeLogger();
  const service = new UserService(
    database,
    createStub<UserRepository>(users),
    createStub<OrganisationRepository>(organisations),
    logger,
  );
  return { service, info };
}

const IDENTITY = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const HTTP_UNPROCESSABLE = 422;

describe('UserService.createUser', () => {
  it('registers a given login identity in the global index, in the same call, lower-cased', async () => {
    const registerIdentity = vi.fn().mockResolvedValue(undefined);
    const { service } = setup({
      insertUser: () => Promise.resolve(userFixture({ identityId: IDENTITY })),
      registerIdentity,
    });

    await service.createUser(context, {
      displayName: 'Sara',
      identityId: IDENTITY.toUpperCase(),
    });

    expect(registerIdentity).toHaveBeenCalledExactlyOnceWith(expect.anything(), IDENTITY);
  });

  it('does not touch the index for a user without an identity', async () => {
    const { service } = setup({ insertUser: () => Promise.resolve(userFixture()) });

    await expect(service.createUser(context, { displayName: 'Sara' })).resolves.toBeDefined();
  });

  it('rejects a login identity that is not a UUID', async () => {
    const { service } = setup({});

    await expect(
      service.createUser(context, { displayName: 'Sara', identityId: 'kc-1' }),
    ).rejects.toBeInstanceOf(RequestValidationError);
  });

  it('creates a user without logging personal data', async () => {
    const insertUser = vi
      .fn()
      .mockResolvedValue(userFixture({ displayName: 'Sara Al Mansoori', mobile: '+971500000000' }));
    const { service, info } = setup({ insertUser });

    await service.createUser(context, { displayName: 'Sara Al Mansoori', mobile: '+971500000000' });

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

  it('turns a duplicate login identity into DUPLICATE (409)', async () => {
    const { service } = setup({
      insertUser: () => Promise.reject(uniqueViolation('users_tenant_id_identity_id_unique')),
    });

    await expect(
      service.createUser(context, { displayName: 'Sara', identityId: IDENTITY }),
    ).rejects.toMatchObject({
      rule: 'DUPLICATE',
      code: 'CONFLICT',
      status: HTTP_CONFLICT,
    });
  });

  it('lets unrelated database failures propagate untouched', async () => {
    const failure = new Error('connection reset');
    const { service } = setup({ insertUser: () => Promise.reject(failure) });

    await expect(service.createUser(context, { displayName: 'Sara' })).rejects.toBe(failure);
  });

  it('does not translate a unique violation of another constraint', async () => {
    const other = uniqueViolation('users_pkey');
    const { service } = setup({ insertUser: () => Promise.reject(other) });

    await expect(service.createUser(context, { displayName: 'Sara' })).rejects.toBe(other);
  });
});

describe('UserService.linkIdentity', () => {
  it('links the identity and registers it, in one transaction', async () => {
    const calls: string[] = [];
    const { service } = setup({
      findUserById: () => Promise.resolve(userFixture()),
      linkIdentity: () => {
        calls.push('link');
        return Promise.resolve(userFixture({ identityId: IDENTITY }));
      },
      registerIdentity: () => {
        calls.push('register');
        return Promise.resolve();
      },
    });

    await service.linkIdentity(context, ID_2, IDENTITY);

    expect(calls).toEqual(['link', 'register']);
  });

  it('reports an unknown user (path id) as not found', async () => {
    const { service } = setup({ findUserById: () => Promise.resolve(undefined) });

    await expect(service.linkIdentity(context, ID_2, IDENTITY)).rejects.toBeInstanceOf(
      TenancyNotFoundError,
    );
  });

  it('refuses a user that already has an identity (409) without registering', async () => {
    const registerIdentity = vi.fn();
    const { service } = setup({
      findUserById: () => Promise.resolve(userFixture({ identityId: IDENTITY })),
      linkIdentity: () => Promise.resolve(undefined),
      registerIdentity,
    });

    await expect(service.linkIdentity(context, ID_2, IDENTITY)).rejects.toMatchObject({
      rule: 'DUPLICATE',
      status: HTTP_CONFLICT,
    });
    expect(registerIdentity).not.toHaveBeenCalled();
  });

  it('turns an identity already used by another user of the tenant into DUPLICATE (409)', async () => {
    const { service } = setup({
      findUserById: () => Promise.resolve(userFixture()),
      linkIdentity: () => Promise.reject(uniqueViolation('users_tenant_id_identity_id_unique')),
    });

    await expect(service.linkIdentity(context, ID_2, IDENTITY)).rejects.toMatchObject({
      rule: 'DUPLICATE',
    });
  });

  it('rejects a malformed identity before touching the database', async () => {
    const { service } = setup({});

    await expect(service.linkIdentity(context, ID_2, 'nope')).rejects.toBeInstanceOf(
      RequestValidationError,
    );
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
