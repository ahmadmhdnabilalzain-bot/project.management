import { describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../../test/support/create-stub.js';
import {
  context,
  createFakeDatabase,
  createFakeLogger,
  foreignKeyViolation,
  ID_1,
  ID_2,
  ID_3,
  ID_4,
  participantFixture,
  projectMemberFixture,
  uniqueViolation,
  userFixture,
} from '../../../../test/support/tenancy-fakes.js';
import { HTTP_CONFLICT } from '../domain/tenancy.errors.js';
import type { ParticipantRepository } from '../repositories/participant.repository.js';
import type { ProjectMemberRepository } from '../repositories/project-member.repository.js';
import type { UserRepository } from '../repositories/user.repository.js';
import { ProjectMemberService } from './project-member.service.js';

function setup(
  members: Parameters<typeof createStub<ProjectMemberRepository>>[0],
  participants: Parameters<typeof createStub<ParticipantRepository>>[0] = {},
  users: Parameters<typeof createStub<UserRepository>>[0] = {},
) {
  const { database } = createFakeDatabase();
  const { logger } = createFakeLogger();
  return new ProjectMemberService(
    database,
    createStub<ProjectMemberRepository>(members),
    createStub<ParticipantRepository>(participants),
    createStub<UserRepository>(users),
    logger,
  );
}

const HTTP_UNPROCESSABLE = 422;
const input = { participantId: ID_3, userId: ID_2 };
const activeParticipant = () => Promise.resolve(participantFixture({ status: 'active' }));
const existingUser = () => Promise.resolve(userFixture());
const membership = () => Promise.resolve({ id: ID_1 });

describe('ProjectMemberService.addMember', () => {
  it('takes the project from the participant and requires an active membership of its organisation', async () => {
    const insertMember = vi.fn().mockResolvedValue(projectMemberFixture());
    const findActiveMembershipForShare = vi.fn().mockImplementation(membership);
    const service = setup(
      { insertMember },
      { findByIdForShare: activeParticipant },
      { findUserById: existingUser, findActiveMembershipForShare },
    );

    await service.addMember(context, input);

    expect(findActiveMembershipForShare).toHaveBeenCalledWith(expect.anything(), ID_2, ID_1);
    expect(insertMember).toHaveBeenCalledWith(
      expect.anything(),
      context.tenantId,
      context.actorUserId,
      {
        projectId: ID_4,
        userId: ID_2,
        participantId: ID_3,
      },
    );
  });

  it('ignores a project id supplied by the caller', async () => {
    const service = setup({}, {}, {});

    await expect(service.addMember(context, { ...input, projectId: ID_1 })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it('reports an unknown participant as REFERENCE_INVALID (422): the id is in the body', async () => {
    const service = setup({}, { findByIdForShare: () => Promise.resolve(undefined) });

    await expect(service.addMember(context, input)).rejects.toMatchObject({
      rule: 'REFERENCE_INVALID',
      status: HTTP_UNPROCESSABLE,
    });
  });

  it('reads the participant FOR SHARE, never with the unlocked lookup', async () => {
    const findById = vi.fn();
    const service = setup({}, { findById, findByIdForShare: () => Promise.resolve(undefined) });

    await expect(service.addMember(context, input)).rejects.toBeDefined();
    expect(findById).not.toHaveBeenCalled();
  });

  it.each(['invited', 'suspended', 'removed'] as const)(
    'refuses a %s participant with PARTICIPANT_NOT_ACTIVE (409)',
    async (status) => {
      const service = setup(
        {},
        { findByIdForShare: () => Promise.resolve(participantFixture({ status })) },
      );

      await expect(service.addMember(context, input)).rejects.toMatchObject({
        rule: 'PARTICIPANT_NOT_ACTIVE',
        code: 'CONFLICT',
        status: HTTP_CONFLICT,
      });
    },
  );

  it('reports an unknown user as REFERENCE_INVALID (422)', async () => {
    const service = setup(
      {},
      { findByIdForShare: activeParticipant },
      { findUserById: () => Promise.resolve(undefined) },
    );

    await expect(service.addMember(context, input)).rejects.toMatchObject({
      rule: 'REFERENCE_INVALID',
      status: HTTP_UNPROCESSABLE,
    });
  });

  it('refuses a user who does not belong to the participant organisation', async () => {
    const service = setup(
      {},
      { findByIdForShare: activeParticipant },
      {
        findUserById: existingUser,
        findActiveMembershipForShare: () => Promise.resolve(undefined),
      },
    );

    await expect(service.addMember(context, input)).rejects.toMatchObject({
      rule: 'NOT_IN_ORGANISATION',
    });
  });

  it('refuses a seat for a record-only participant: nobody from it logs in (R-62)', async () => {
    const insert = vi.fn();
    const service = setup(
      { insertMember: insert },
      {
        findByIdForShare: () =>
          Promise.resolve(
            participantFixture({
              status: 'active',
              partyType: 'authority',
              partyClass: 'authority',
              tier: 'verification',
              accessMode: 'record_only',
            }),
          ),
      },
      { findUserById: existingUser },
    );

    await expect(service.addMember(context, input)).rejects.toMatchObject({
      rule: 'RECORD_ONLY_PARTICIPANT',
      code: 'RECORD_ONLY_PARTICIPANT',
      status: 422,
    });
    expect(insert).not.toHaveBeenCalled();
  });

  it('turns a second seat for the same user on a project into DUPLICATE (409)', async () => {
    const service = setup(
      {
        insertMember: () => Promise.reject(uniqueViolation('project_members_project_user_unique')),
      },
      { findByIdForShare: activeParticipant },
      { findUserById: existingUser, findActiveMembershipForShare: membership },
    );

    await expect(service.addMember(context, input)).rejects.toMatchObject({
      rule: 'DUPLICATE',
      code: 'CONFLICT',
      status: HTTP_CONFLICT,
    });
  });

  it.each(['project_members_participant_fk', 'project_members_user_fk'])(
    'maps a concurrent delete (FK %s) to REFERENCE_INVALID',
    async (constraint) => {
      const service = setup(
        { insertMember: () => Promise.reject(foreignKeyViolation(constraint)) },
        { findByIdForShare: activeParticipant },
        { findUserById: existingUser, findActiveMembershipForShare: membership },
      );

      await expect(service.addMember(context, input)).rejects.toMatchObject({
        rule: 'REFERENCE_INVALID',
        status: HTTP_UNPROCESSABLE,
      });
    },
  );

  it('does not translate a foreign-key violation of another constraint', async () => {
    const other = foreignKeyViolation('project_members_created_by_fk');
    const service = setup(
      { insertMember: () => Promise.reject(other) },
      { findByIdForShare: activeParticipant },
      { findUserById: existingUser, findActiveMembershipForShare: membership },
    );

    await expect(service.addMember(context, input)).rejects.toBe(other);
  });
});

describe('ProjectMemberService.assignRole', () => {
  const role = { projectMemberId: ID_4, roleKey: 'site_engineer' };
  const everywhere = { disciplines: 'all' as const, locations: 'all' as const };

  const seated = (
    insertRole: NonNullable<Parameters<typeof setup>[0]['insertRole']>,
    paths: Record<string, string> = {},
  ) =>
    setup(
      {
        findMemberById: () => Promise.resolve(projectMemberFixture()),
        findLocationPaths: () => Promise.resolve(new Map(Object.entries(paths))),
        isHostCompany: () => Promise.resolve(false),
        insertRole,
      },
      { findByIdForShare: activeParticipant },
    );

  it.each([
    ['the whole project', everywhere, {}],
    ['lists', { disciplines: ['MEP'], locations: [ID_1] }, { [ID_1]: '/SITE/B1' }],
  ])('stores the role with %s', async (_label, abacConditions, paths) => {
    const insertRole = vi.fn().mockResolvedValue({ id: ID_1 });

    await seated(insertRole, paths).assignRole(context, { ...role, abacConditions });

    expect(insertRole).toHaveBeenCalledWith(
      expect.anything(),
      context.tenantId,
      context.actorUserId,
      { ...role, abacConditions },
    );
  });

  it('defaults to no conditions for a role that needs none', async () => {
    const insertRole = vi.fn().mockResolvedValue({ id: ID_1 });

    await seated(insertRole).assignRole(context, { ...role, roleKey: 'project_manager' });

    expect(insertRole).toHaveBeenCalledWith(
      expect.anything(),
      context.tenantId,
      context.actorUserId,
      { ...role, roleKey: 'project_manager', abacConditions: {} },
    );
  });

  it.each([
    ['disciplines', { locations: 'all' as const }],
    ['locations', { disciplines: 'all' as const }],
  ])('refuses a role that needs %s without a value, naming it', async (field, abacConditions) => {
    const insertRole = vi.fn();

    await expect(
      seated(insertRole).assignRole(context, { ...role, abacConditions }),
    ).rejects.toMatchObject({
      rule: 'ROLE_CONDITIONS_INCOMPLETE',
      code: 'VALIDATION_FAILED',
      status: HTTP_UNPROCESSABLE,
      message: expect.stringMatching(new RegExp(`^${field}:`)) as string,
    });
    expect(insertRole).not.toHaveBeenCalled();
  });

  it('refuses a location that is not a live location of the project', async () => {
    const insertRole = vi.fn();

    await expect(
      seated(insertRole).assignRole(context, {
        ...role,
        abacConditions: { disciplines: 'all', locations: [ID_1] },
      }),
    ).rejects.toMatchObject({ rule: 'REFERENCE_INVALID', status: HTTP_UNPROCESSABLE });
    expect(insertRole).not.toHaveBeenCalled();
  });

  it.each([
    ['a role that does not exist', 'site_wizard', 'UNKNOWN_ROLE'],
    ['a company role', 'tenant_admin', 'COMPANY_ROLE'],
    ['a role of another class of party', 'developer_representative', 'PARTY_TYPE_NOT_ALLOWED'],
  ])('refuses %s', async (_what, roleKey, rule) => {
    const insertRole = vi.fn();

    await expect(
      seated(insertRole).assignRole(context, { ...role, roleKey }),
    ).rejects.toMatchObject({ rule });
    expect(insertRole).not.toHaveBeenCalled();
  });

  it('refuses a role given to oneself (threat T-03)', async () => {
    const insertRole = vi.fn();
    const { userId } = projectMemberFixture();

    await expect(
      seated(insertRole).assignRole(
        { ...context, actorUserId: userId },
        { ...role, abacConditions: everywhere },
      ),
    ).rejects.toMatchObject({ rule: 'OWN_ROLE', status: 403 });
    expect(insertRole).not.toHaveBeenCalled();
  });

  it('rejects a malformed role key', async () => {
    const service = setup({});

    await expect(
      service.assignRole(context, { ...role, roleKey: 'Site Engineer' }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it('reports an unknown project member as REFERENCE_INVALID (422): the id is in the body', async () => {
    const service = setup({ findMemberById: () => Promise.resolve(undefined) });

    await expect(service.assignRole(context, role)).rejects.toMatchObject({
      rule: 'REFERENCE_INVALID',
      status: HTTP_UNPROCESSABLE,
    });
  });

  it.each(['invited', 'suspended', 'removed'] as const)(
    'refuses a role for a member whose participant is %s (409)',
    async (status) => {
      const insertRole = vi.fn();
      const service = setup(
        { findMemberById: () => Promise.resolve(projectMemberFixture()), insertRole },
        { findByIdForShare: () => Promise.resolve(participantFixture({ status })) },
      );

      await expect(service.assignRole(context, role)).rejects.toMatchObject({
        rule: 'PARTICIPANT_NOT_ACTIVE',
        code: 'CONFLICT',
        status: HTTP_CONFLICT,
      });
      expect(insertRole).not.toHaveBeenCalled();
    },
  );

  it('refuses a role when the participant row is gone (409)', async () => {
    const service = setup(
      { findMemberById: () => Promise.resolve(projectMemberFixture()) },
      { findByIdForShare: () => Promise.resolve(undefined) },
    );

    await expect(service.assignRole(context, role)).rejects.toMatchObject({
      rule: 'PARTICIPANT_NOT_ACTIVE',
    });
  });

  it('turns a second grant of the same role key into DUPLICATE (409)', async () => {
    const service = setup(
      {
        findLocationPaths: () => Promise.resolve(new Map()),
        isHostCompany: () => Promise.resolve(false),
        findMemberById: () => Promise.resolve(projectMemberFixture()),
        insertRole: () =>
          Promise.reject(uniqueViolation('project_member_roles_member_role_unique')),
      },
      { findByIdForShare: activeParticipant },
    );

    await expect(
      service.assignRole(context, { ...role, abacConditions: everywhere }),
    ).rejects.toMatchObject({
      rule: 'DUPLICATE',
      code: 'CONFLICT',
      status: HTTP_CONFLICT,
    });
  });

  it('maps a concurrent delete of the member to REFERENCE_INVALID', async () => {
    const service = setup(
      {
        findLocationPaths: () => Promise.resolve(new Map()),
        isHostCompany: () => Promise.resolve(false),
        findMemberById: () => Promise.resolve(projectMemberFixture()),
        insertRole: () => Promise.reject(foreignKeyViolation('project_member_roles_member_fk')),
      },
      { findByIdForShare: activeParticipant },
    );

    await expect(
      service.assignRole(context, { ...role, abacConditions: everywhere }),
    ).rejects.toMatchObject({
      rule: 'REFERENCE_INVALID',
      status: HTTP_UNPROCESSABLE,
    });
  });

  it('rejects conditions of an unknown shape before touching the database', async () => {
    const service = setup({});

    await expect(
      service.assignRole(context, { ...role, abacConditions: { A3: 'MEP' } }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});
