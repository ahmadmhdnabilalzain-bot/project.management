import { describe, expect, it, vi } from 'vitest';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import { createStub } from '../../../../test/support/create-stub.js';
import {
  ACTOR,
  context,
  createFakeDatabase,
  createFakeLogger,
  ID_1,
  ID_2,
  ID_3,
  organisationFixture,
  TENANT,
} from '../../../../test/support/tenancy-fakes.js';
import { HTTP_CONFLICT, TenancyNotFoundError, TenancyRuleError } from '../domain/tenancy.errors.js';
import type { OrganisationRepository } from '../repositories/organisation.repository.js';
import { OrganisationService } from './organisation.service.js';

function setup(repository: Parameters<typeof createStub<OrganisationRepository>>[0]) {
  const { database, tenants } = createFakeDatabase();
  const { logger, info } = createFakeLogger();
  const service = new OrganisationService(
    database,
    createStub<OrganisationRepository>(repository),
    logger,
  );
  return { service, tenants, info };
}

const CURRENT_VERSION = 5;
const NEXT_VERSION = CURRENT_VERSION + 1;
const validInput = { legalNameEn: 'Acme Contracting LLC', partyTypes: ['contractor'] };

describe('OrganisationService.create', () => {
  it('inserts inside the actor tenant, stamps the actor and logs without names', async () => {
    const insert = vi.fn().mockResolvedValue(organisationFixture());
    const { service, tenants, info } = setup({ insert });

    await service.create(context, validInput);

    expect(tenants).toEqual([TENANT]);
    expect(insert).toHaveBeenCalledWith(
      expect.anything(),
      TENANT,
      ACTOR,
      expect.objectContaining({ legalNameEn: 'Acme Contracting LLC', parentOrgId: null }),
    );
    const logged = JSON.stringify(info.mock.calls);
    expect(logged).toContain(ID_1);
    expect(logged).not.toContain('Acme');
  });

  it.each([
    ['blank name', { ...validInput, legalNameEn: ' ' }],
    ['no party type', { ...validInput, partyTypes: [] }],
    ['a smuggled tenant id', { ...validInput, tenantId: ID_2 }],
  ])('rejects %s before touching the database', async (_label, input) => {
    const { service, tenants } = setup({});

    await expect(service.create(context, input)).rejects.toBeInstanceOf(RequestValidationError);
    expect(tenants).toEqual([]);
  });

  it('refuses a parent that does not exist in the tenant', async () => {
    const { service } = setup({ findById: () => Promise.resolve(undefined) });

    await expect(
      service.create(context, { ...validInput, parentOrgId: ID_2 }),
    ).rejects.toMatchObject({
      rule: 'REFERENCE_INVALID',
    });
  });
});

describe('OrganisationService.get', () => {
  it('reports a missing (or other-tenant) organisation as not found', async () => {
    const { service } = setup({ findById: () => Promise.resolve(undefined) });

    await expect(service.get(context, ID_1)).rejects.toBeInstanceOf(TenancyNotFoundError);
  });
});

describe('OrganisationService.update', () => {
  const update = { ...validInput, expectedVersion: 1 };

  it('applies the change and returns the new row', async () => {
    const updated = organisationFixture({ version: NEXT_VERSION });
    const { service } = setup({
      findById: () => Promise.resolve(organisationFixture()),
      update: () => Promise.resolve(updated),
    });

    await expect(service.update(context, ID_1, update)).resolves.toBe(updated);
  });

  it('rejects a stale version with STALE_VERSION and status 409 (R-5)', async () => {
    const { service } = setup({
      findById: () => Promise.resolve(organisationFixture({ version: CURRENT_VERSION })),
      update: () => Promise.resolve(undefined),
    });

    const failure = service.update(context, ID_1, update);

    await expect(failure).rejects.toBeInstanceOf(TenancyRuleError);
    await expect(failure).rejects.toMatchObject({
      rule: 'STALE_VERSION',
      code: 'STALE_VERSION',
      status: HTTP_CONFLICT,
    });
  });

  it('reports an unknown organisation as not found', async () => {
    const { service } = setup({ findById: () => Promise.resolve(undefined) });

    await expect(service.update(context, ID_1, update)).rejects.toBeInstanceOf(
      TenancyNotFoundError,
    );
  });

  it('refuses to make an organisation its own parent', async () => {
    const { service } = setup({ findById: () => Promise.resolve(organisationFixture()) });

    await expect(
      service.update(context, ID_1, { ...update, parentOrgId: ID_1 }),
    ).rejects.toMatchObject({
      rule: 'PARENT_CYCLE',
    });
  });

  it('refuses a parent that is a descendant (ID_1 <- ID_2 <- ID_3)', async () => {
    const chain = new Map([
      [ID_1, organisationFixture({ id: ID_1 })],
      [ID_2, organisationFixture({ id: ID_2, parentOrgId: ID_1 })],
      [ID_3, organisationFixture({ id: ID_3, parentOrgId: ID_2 })],
    ]);
    const { service } = setup({
      findById: (_tx: unknown, id: string) => Promise.resolve(chain.get(id)),
    });

    await expect(
      service.update(context, ID_1, { ...update, parentOrgId: ID_3 }),
    ).rejects.toMatchObject({
      rule: 'PARENT_CYCLE',
    });
  });

  it('refuses a parent that does not exist', async () => {
    const { service } = setup({
      findById: (_tx: unknown, id: string) =>
        Promise.resolve(id === ID_1 ? organisationFixture() : undefined),
    });

    await expect(
      service.update(context, ID_1, { ...update, parentOrgId: ID_2 }),
    ).rejects.toMatchObject({
      rule: 'REFERENCE_INVALID',
    });
  });

  it('requires the expected version in the input', async () => {
    const { service } = setup({});

    await expect(service.update(context, ID_1, validInput)).rejects.toBeInstanceOf(
      RequestValidationError,
    );
  });
});
