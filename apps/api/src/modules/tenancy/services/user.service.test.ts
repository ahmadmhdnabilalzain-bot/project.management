import { describe, expect, it, vi } from 'vitest';
import {
  context,
  foreignKeyViolation,
  ID_1,
  ID_2,
  organisationFixture,
  uniqueViolation,
  userFixture,
} from '../../../../test/support/tenancy-fakes.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import { HTTP_CONFLICT, TenancyNotFoundError } from '../domain/tenancy.errors.js';
import {
  setup,
  IDENTITY,
  HTTP_UNPROCESSABLE,
  HTTP_BAD_REQUEST,
} from '../../../../test/support/user-service-setup.js';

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

const INVITEE = { organisationId: ID_1, address: 'person@example.test' };

describe('UserService.inviteUser', () => {
  it('stores only the hash of the token it returns, bound to the user and tenant', async () => {
    const insert = vi.fn().mockResolvedValue(undefined);
    const { service, tokens } = setup(
      { lockUserById: () => Promise.resolve(userFixture()) },
      {},
      { insert },
    );

    const issued = await service.inviteUser(context, ID_2, INVITEE);

    const stored = insert.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(stored).toMatchObject({ tenantId: context.tenantId, userId: ID_2 });
    expect(stored['tokenHash']).toBe(tokens.parse(issued.token).tokenHash);
    expect(JSON.stringify(stored)).not.toContain(issued.token);
    expect(JSON.stringify(stored)).not.toContain(INVITEE.address);
    expect(issued.token.startsWith(`${context.tenantId}.`)).toBe(true);
  });

  it('reports an unknown user (path id) as not found', async () => {
    const { service } = setup({
      lockUserById: () => Promise.resolve(undefined),
    });

    await expect(service.inviteUser(context, ID_2, INVITEE)).rejects.toBeInstanceOf(
      TenancyNotFoundError,
    );
  });

  it('refuses a user that already has an identity (409)', async () => {
    const insert = vi.fn();
    const { service } = setup(
      {
        lockUserById: () => Promise.resolve(userFixture({ identityId: IDENTITY })),
      },
      {},
      { insert },
    );

    await expect(service.inviteUser(context, ID_2, INVITEE)).rejects.toMatchObject({
      rule: 'DUPLICATE',
      status: HTTP_CONFLICT,
    });
    expect(insert).not.toHaveBeenCalled();
  });
});

describe('UserService.removeUser', () => {
  it('soft-deletes, then drops the old identity from the index', async () => {
    const calls: string[] = [];
    const { service } = setup({
      lockUserById: () => Promise.resolve(userFixture({ identityId: IDENTITY })),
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
      lockUserById: () => Promise.resolve(userFixture()),
      softDelete: () => Promise.resolve(userFixture()),
    });

    await expect(service.removeUser(context, ID_2)).resolves.toBeUndefined();
  });

  it('reports an unknown user as not found', async () => {
    const { service } = setup({ lockUserById: () => Promise.resolve(undefined) });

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
      { findByIdLocked: () => Promise.resolve(undefined) },
    );

    await expect(service.addMembership(context, input)).rejects.toMatchObject({
      rule: 'REFERENCE_INVALID',
      status: HTTP_UNPROCESSABLE,
    });
  });

  it('refuses a user in an organisation whose every party type has no login', async () => {
    const insertMembership = vi.fn();
    const { service } = setup(
      { findUserById: () => Promise.resolve(userFixture()), insertMembership },
      {
        findByIdLocked: () =>
          Promise.resolve(organisationFixture({ partyTypes: ['domestic_subcontractor'] })),
      },
    );

    await expect(
      service.addMembership(context, { userId: ID_1, organisationId: ID_2 }),
    ).rejects.toMatchObject({ rule: 'RECORD_ONLY_PARTICIPANT' });
    expect(insertMembership).not.toHaveBeenCalled();
  });

  it.each(['memberships_user_fk', 'memberships_organisation_fk'])(
    'maps a concurrent delete (FK %s) to REFERENCE_INVALID',
    async (constraint) => {
      const { service } = setup(
        {
          findUserById: () => Promise.resolve(userFixture()),
          insertMembership: () => Promise.reject(foreignKeyViolation(constraint)),
        },
        { findByIdLocked: () => Promise.resolve(organisationFixture()) },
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
      { findByIdLocked: () => Promise.resolve(organisationFixture()) },
    );

    await expect(service.addMembership(context, input)).rejects.toBe(other);
  });

  it('links an existing user and organisation', async () => {
    const insertMembership = vi
      .fn()
      .mockResolvedValue({ id: ID_1, userId: ID_2, organisationId: ID_1 });
    const { service } = setup(
      { findUserById: () => Promise.resolve(userFixture()), insertMembership },
      { findByIdLocked: () => Promise.resolve(organisationFixture()) },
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
      { findByIdLocked: () => Promise.resolve(organisationFixture()) },
    );

    await expect(service.addMembership(context, input)).rejects.toMatchObject({
      rule: 'DUPLICATE',
      code: 'CONFLICT',
      status: HTTP_CONFLICT,
    });
  });
});
