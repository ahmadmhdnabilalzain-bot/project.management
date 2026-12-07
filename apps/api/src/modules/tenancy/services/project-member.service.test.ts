import { describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../../test/support/create-stub.js';
import {
  context,
  createFakeDatabase,
  createFakeLogger,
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

const input = { participantId: ID_3, userId: ID_2 };
const activeParticipant = () => Promise.resolve(participantFixture({ status: 'active' }));
const existingUser = () => Promise.resolve(userFixture());
const membership = () => Promise.resolve({ id: ID_1 });

describe('ProjectMemberService.addMember', () => {
  it('takes the project from the participant and requires an active membership of its organisation', async () => {
    const insertMember = vi.fn().mockResolvedValue(projectMemberFixture());
    const findActiveMembership = vi.fn().mockImplementation(membership);
    const service = setup(
      { insertMember },
      { findById: activeParticipant },
      { findUserById: existingUser, findActiveMembership },
    );

    await service.addMember(context, input);

    expect(findActiveMembership).toHaveBeenCalledWith(expect.anything(), ID_2, ID_1);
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

  it('reports an unknown participant as not found', async () => {
    const service = setup({}, { findById: () => Promise.resolve(undefined) });

    await expect(service.addMember(context, input)).rejects.toThrow('Participant not found.');
  });

  it.each(['invited', 'suspended', 'removed'] as const)(
    'refuses a %s participant with PARTICIPANT_NOT_ACTIVE (409)',
    async (status) => {
      const service = setup(
        {},
        { findById: () => Promise.resolve(participantFixture({ status })) },
      );

      await expect(service.addMember(context, input)).rejects.toMatchObject({
        rule: 'PARTICIPANT_NOT_ACTIVE',
        code: 'CONFLICT',
        status: HTTP_CONFLICT,
      });
    },
  );

  it('reports an unknown user as not found', async () => {
    const service = setup(
      {},
      { findById: activeParticipant },
      { findUserById: () => Promise.resolve(undefined) },
    );

    await expect(service.addMember(context, input)).rejects.toThrow('User not found.');
  });

  it('refuses a user who does not belong to the participant organisation', async () => {
    const service = setup(
      {},
      { findById: activeParticipant },
      { findUserById: existingUser, findActiveMembership: () => Promise.resolve(undefined) },
    );

    await expect(service.addMember(context, input)).rejects.toMatchObject({
      rule: 'NOT_IN_ORGANISATION',
    });
  });

  it('turns a second seat for the same user on a project into DUPLICATE (409)', async () => {
    const service = setup(
      {
        insertMember: () => Promise.reject(uniqueViolation('project_members_project_user_unique')),
      },
      { findById: activeParticipant },
      { findUserById: existingUser, findActiveMembership: membership },
    );

    await expect(service.addMember(context, input)).rejects.toMatchObject({
      rule: 'DUPLICATE',
      code: 'CONFLICT',
      status: HTTP_CONFLICT,
    });
  });
});

describe('ProjectMemberService.assignRole', () => {
  const role = { projectMemberId: ID_4, roleKey: 'site_engineer' };

  it('stores the role with its ABAC conditions', async () => {
    const insertRole = vi
      .fn()
      .mockResolvedValue({ id: ID_1, ...role, abacConditions: { A3: 'MEP' } });
    const service = setup({
      findMemberById: () => Promise.resolve(projectMemberFixture()),
      insertRole,
    });

    await service.assignRole(context, { ...role, abacConditions: { A3: 'MEP' } });

    expect(insertRole).toHaveBeenCalledWith(
      expect.anything(),
      context.tenantId,
      context.actorUserId,
      {
        ...role,
        abacConditions: { A3: 'MEP' },
      },
    );
  });

  it('defaults to no conditions', async () => {
    const insertRole = vi.fn().mockResolvedValue({ id: ID_1 });
    const service = setup({
      findMemberById: () => Promise.resolve(projectMemberFixture()),
      insertRole,
    });

    await service.assignRole(context, role);

    expect(insertRole).toHaveBeenCalledWith(
      expect.anything(),
      context.tenantId,
      context.actorUserId,
      {
        ...role,
        abacConditions: {},
      },
    );
  });

  it('rejects a malformed role key', async () => {
    const service = setup({});

    await expect(
      service.assignRole(context, { ...role, roleKey: 'Site Engineer' }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it('requires an existing project member', async () => {
    const service = setup({ findMemberById: () => Promise.resolve(undefined) });

    await expect(service.assignRole(context, role)).rejects.toThrow('Project member not found.');
  });
});
