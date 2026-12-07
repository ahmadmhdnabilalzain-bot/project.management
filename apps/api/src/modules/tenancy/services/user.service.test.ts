import { describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../../test/support/create-stub.js';
import {
  context,
  createFakeDatabase,
  createFakeLogger,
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

describe('UserService.createUser', () => {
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
      service.createUser(context, { displayName: 'Sara', identityId: 'kc-1' }),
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

describe('UserService.getUser', () => {
  it('reports a missing user as not found', async () => {
    const { service } = setup({ findUserById: () => Promise.resolve(undefined) });

    await expect(service.getUser(context, ID_2)).rejects.toBeInstanceOf(TenancyNotFoundError);
  });
});

describe('UserService.addMembership', () => {
  const input = { userId: ID_2, organisationId: ID_1 };

  it('requires the user to exist', async () => {
    const { service } = setup({ findUserById: () => Promise.resolve(undefined) });

    await expect(service.addMembership(context, input)).rejects.toThrow('User not found.');
  });

  it('requires the organisation to exist', async () => {
    const { service } = setup(
      { findUserById: () => Promise.resolve(userFixture()) },
      { findById: () => Promise.resolve(undefined) },
    );

    await expect(service.addMembership(context, input)).rejects.toThrow('Organisation not found.');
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
