import {
  PARTICIPANT_TRANSITIONS,
  PARTICIPANT_STATUSES,
  type ParticipantTransition,
} from '@pm/contracts';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import { describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../../test/support/create-stub.js';
import {
  context,
  createFakeDatabase,
  createFakeLogger,
  foreignKeyViolation,
  ID_1,
  ID_3,
  ID_4,
  organisationFixture,
  participantFixture,
  uniqueViolation,
} from '../../../../test/support/tenancy-fakes.js';
import { HTTP_CONFLICT, TenancyNotFoundError } from '../domain/tenancy.errors.js';
import type { OrganisationRepository } from '../repositories/organisation.repository.js';
import type { ProjectStages } from '../../../platform/project-stages/project-stages.js';
import type { ParticipantRepository } from '../repositories/participant.repository.js';
import { ParticipantService } from './participant.service.js';
import type { Outbox } from '../../../platform/events/outbox.js';

function setup(
  participants: Parameters<typeof createStub<ParticipantRepository>>[0],
  organisations: Parameters<typeof createStub<OrganisationRepository>>[0] = {},
  stages: Parameters<typeof createStub<ProjectStages>>[0] = {},
) {
  const { database } = createFakeDatabase();
  const { logger } = createFakeLogger();
  return new ParticipantService(
    database,
    createStub<ParticipantRepository>({
      lockProject: () => Promise.resolve([]),
      ...participants,
    }),
    createStub<OrganisationRepository>(organisations),
    createStub<ProjectStages>(stages),
    createStub<Outbox>({ emit: () => Promise.resolve('event') }),
    logger,
  );
}

const HTTP_UNPROCESSABLE = 422;
const invite = { projectId: ID_4, organisationId: ID_1, partyType: 'main_contractor' };

describe('ParticipantService.invite', () => {
  it('records the organisation, party type and inviter', async () => {
    const insert = vi.fn().mockResolvedValue(participantFixture());
    const service = setup(
      { projectExists: () => Promise.resolve(true), insert },
      { findById: () => Promise.resolve(organisationFixture()) },
    );

    await service.invite(context, invite);

    expect(insert).toHaveBeenCalledWith(expect.anything(), context.tenantId, context.actorUserId, {
      ...invite,
      accessMode: 'user',
      specialism: null,
      authorityKind: null,
      contractReference: null,
    });
  });

  it('gives a record-only party the record-only mode, from the catalogue (L-040)', async () => {
    const insert = vi.fn().mockResolvedValue(participantFixture());
    const service = setup(
      { projectExists: () => Promise.resolve(true), insert },
      { findById: () => Promise.resolve(organisationFixture({ partyTypes: ['authority'] })) },
    );

    await service.invite(context, {
      ...invite,
      partyType: 'authority',
      authorityKind: 'civil_defence',
    });

    expect(insert).toHaveBeenCalledWith(
      expect.anything(),
      context.tenantId,
      context.actorUserId,
      expect.objectContaining({
        partyType: 'authority',
        accessMode: 'record_only',
        authorityKind: 'civil_defence',
      }),
    );
  });

  it('refuses a login for a record-only party before touching the database (R-62)', async () => {
    const insert = vi.fn();
    const service = setup({ projectExists: () => Promise.resolve(true), insert });

    await expect(
      service.invite(context, { ...invite, partyType: 'fm_operator', accessMode: 'user' }),
    ).rejects.toBeInstanceOf(RequestValidationError);
    expect(insert).not.toHaveBeenCalled();
  });

  it.each(['consultant', 'contractor', 'subcontractor'])(
    'refuses the retired v1 id %s (it is a class id now)',
    async (legacy) => {
      const service = setup({});

      await expect(
        service.invite(context, { ...invite, partyType: legacy }),
      ).rejects.toBeInstanceOf(RequestValidationError);
    },
  );

  it('requires an existing project', async () => {
    const service = setup({ projectExists: () => Promise.resolve(false) });

    await expect(service.invite(context, invite)).rejects.toMatchObject({
      rule: 'REFERENCE_INVALID',
      status: HTTP_UNPROCESSABLE,
      message: 'The referenced project does not exist.',
    });
  });

  it('requires an existing organisation', async () => {
    const service = setup(
      { projectExists: () => Promise.resolve(true) },
      { findById: () => Promise.resolve(undefined) },
    );

    await expect(service.invite(context, invite)).rejects.toMatchObject({
      rule: 'REFERENCE_INVALID',
      status: HTTP_UNPROCESSABLE,
      message: 'The referenced organisation does not exist.',
    });
  });

  it('refuses a party type the organisation does not declare (422, validation code)', async () => {
    const insert = vi.fn();
    const service = setup(
      { projectExists: () => Promise.resolve(true), insert },
      { findById: () => Promise.resolve(organisationFixture({ partyTypes: ['main_contractor'] })) },
    );

    await expect(
      service.invite(context, { ...invite, partyType: 'lead_consultant' }),
    ).rejects.toMatchObject({
      rule: 'PARTY_TYPE_NOT_ALLOWED',
      code: 'VALIDATION_FAILED',
      status: HTTP_UNPROCESSABLE,
    });
    expect(insert).not.toHaveBeenCalled();
  });

  it.each(['participants_project_fk', 'participants_organisation_fk'])(
    'maps a concurrent delete (FK %s) to REFERENCE_INVALID, not a 500',
    async (constraint) => {
      const service = setup(
        {
          projectExists: () => Promise.resolve(true),
          insert: () => Promise.reject(foreignKeyViolation(constraint)),
        },
        { findById: () => Promise.resolve(organisationFixture()) },
      );

      await expect(service.invite(context, invite)).rejects.toMatchObject({
        rule: 'REFERENCE_INVALID',
        status: HTTP_UNPROCESSABLE,
      });
    },
  );

  it('does not translate a foreign-key violation of another constraint', async () => {
    const other = foreignKeyViolation('participants_invited_by_fk');
    const service = setup(
      { projectExists: () => Promise.resolve(true), insert: () => Promise.reject(other) },
      { findById: () => Promise.resolve(organisationFixture()) },
    );

    await expect(service.invite(context, invite)).rejects.toBe(other);
  });

  it('rejects a party type outside the catalogue', async () => {
    const service = setup({});

    await expect(service.invite(context, { ...invite, partyType: 'owner' })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it('turns a repeat of the same project, organisation and party type into DUPLICATE (R-22)', async () => {
    const service = setup(
      {
        projectExists: () => Promise.resolve(true),
        insert: () =>
          Promise.reject(uniqueViolation('participants_project_organisation_party_live_unique')),
      },
      { findById: () => Promise.resolve(organisationFixture()) },
    );

    await expect(service.invite(context, invite)).rejects.toMatchObject({
      rule: 'DUPLICATE',
      code: 'CONFLICT',
      status: HTTP_CONFLICT,
    });
  });
});

describe('ParticipantService lifecycle (spec 01 section 5.5)', () => {
  const actions = [
    'accept',
    'suspend',
    'remove',
  ] as const satisfies readonly ParticipantTransition[];
  const cases = actions.flatMap((action) =>
    PARTICIPANT_STATUSES.map((status) => ({
      action,
      status,
      allowed: (PARTICIPANT_TRANSITIONS[action].from as readonly string[]).includes(status),
    })),
  );

  it.each(cases)(
    '$action from $status is allowed: $allowed',
    async ({ action, status, allowed }) => {
      const target = PARTICIPANT_TRANSITIONS[action].to;
      const transition = vi.fn().mockResolvedValue(participantFixture({ status: target }));
      const service = setup({
        findById: () => Promise.resolve(participantFixture({ status })),
        transition,
      });

      const result = service[action](context, ID_3);

      if (allowed) {
        await expect(result).resolves.toMatchObject({ status: target });
        expect(transition).toHaveBeenCalledWith(
          expect.anything(),
          ID_3,
          status,
          target,
          context.actorUserId,
          undefined,
        );
      } else {
        await expect(result).rejects.toMatchObject({
          rule: 'ILLEGAL_TRANSITION',
          code: 'CONFLICT',
          status: HTTP_CONFLICT,
        });
        expect(transition).not.toHaveBeenCalled();
      }
    },
  );

  it('refuses when another request already moved the participant (compare-and-set lost)', async () => {
    const service = setup({
      findById: () => Promise.resolve(participantFixture({ status: 'invited' })),
      transition: () => Promise.resolve(undefined),
    });

    await expect(service.accept(context, ID_3)).rejects.toMatchObject({
      rule: 'ILLEGAL_TRANSITION',
    });
  });

  it('says in a sentence why a sole originator cannot be removed (GR015)', async () => {
    const refusal = new Error('Failed query', {
      cause: Object.assign(new Error('hand its records over first'), { code: 'GR015' }),
    });
    const service = setup({
      findById: () => Promise.resolve(participantFixture({ status: 'suspended' })),
      transition: () => Promise.reject(refusal),
    });

    await expect(service.remove(context, ID_3)).rejects.toMatchObject({
      rule: 'RECORDS_TO_HAND_OVER',
      code: 'RECORDS_TO_HAND_OVER',
      status: HTTP_CONFLICT,
      message: expect.stringContaining('Suspend it, or leave it suspended') as unknown,
    });
  });

  it('reports an unknown participant as not found', async () => {
    const service = setup({ findById: () => Promise.resolve(undefined) });

    await expect(service.suspend(context, ID_3)).rejects.toBeInstanceOf(TenancyNotFoundError);
  });
});

describe('ParticipantService guard G1', () => {
  it.each([
    ['lead_consultant', 'active', 1],
    ['lead_consultant', 'suspended', 0],
    ['main_contractor', 'active', 0],
  ] as const)('a %s that becomes %s meets the guard %i times', async (partyType, to, times) => {
    const advance = vi.fn().mockResolvedValue(true);
    const before = participantFixture({
      partyType,
      status: to === 'active' ? 'invited' : 'active',
    });
    const service = setup(
      {
        findById: () => Promise.resolve(before),
        transition: () => Promise.resolve({ ...before, status: to }),
      },
      {},
      { advance },
    );

    await service[to === 'active' ? 'accept' : 'suspend'](context, before.id);

    expect(advance).toHaveBeenCalledTimes(times);
  });
});
