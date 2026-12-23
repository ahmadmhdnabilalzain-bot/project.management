import { Outbox } from '../src/platform/events/outbox.js';
import { realProjectStages } from './support/project-stages.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OrganisationRepository } from '../src/modules/tenancy/repositories/organisation.repository.js';
import { ParticipantRepository } from '../src/modules/tenancy/repositories/participant.repository.js';
import { ProjectMemberRepository } from '../src/modules/tenancy/repositories/project-member.repository.js';
import { UserRepository } from '../src/modules/tenancy/repositories/user.repository.js';
import { OrganisationService } from '../src/modules/tenancy/services/organisation.service.js';
import { ParticipantService } from '../src/modules/tenancy/services/participant.service.js';
import { ProjectMemberService } from '../src/modules/tenancy/services/project-member.service.js';
import type { Database } from '../src/platform/database/database.js';
import {
  A,
  B,
  IDENTITIES,
  startTenancyDatabase,
  type TenancyDatabase,
  TENANT_A,
  TENANT_B,
} from './support/tenancy-database.js';
import { createFakeLogger } from './support/tenancy-fakes.js';
import { createLinkedUser, createUserService } from './support/user-linking.js';

const SECOND_VERSION = 2;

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

describe('table constraints', () => {
  it('R-22: one participant per project, organisation and party type', async () => {
    const duplicate = adminPool.query(
      `insert into participants (tenant_id, project_id, organisation_id, party_type) values ('${TENANT_A}', '${A.project}', '${A.organisation}', 'main_contractor')`,
    );
    const otherPartyType = adminPool.query(
      `insert into participants (tenant_id, project_id, organisation_id, party_type) values ('${TENANT_A}', '${A.project}', '${A.organisation}', 'lead_consultant') returning id`,
    );

    await expect(duplicate).rejects.toThrow('participants_project_organisation_party_live_unique');
    await expect(otherPartyType).resolves.toBeDefined();
  });

  it('a project member cannot name a project different from its participant project', async () => {
    const otherProject = '5a000000-0000-4000-8000-0000000000ff';
    await adminPool.query(`insert into projects (id, tenant_id, name) values ($1, $2, 'A Villa')`, [
      otherProject,
      TENANT_A,
    ]);

    const mismatched = adminPool.query(
      `insert into project_members (tenant_id, project_id, user_id, participant_id) values ($1, $2, $3, $4)`,
      [TENANT_A, otherProject, A.otherUser, A.participant],
    );

    await expect(mismatched).rejects.toThrow('project_members_participant_fk');
  });

  it('a user seats on a project once', async () => {
    const again = adminPool.query(
      `insert into project_members (tenant_id, project_id, user_id, participant_id) values ($1, $2, $3, $4)`,
      [TENANT_A, A.project, A.user, A.participant],
    );

    await expect(again).rejects.toThrow('project_members_project_user_unique');
  });

  it.each([
    [
      'an empty party type list',
      `insert into organisations (tenant_id, legal_name_en, party_types) values ('${TENANT_A}', 'X', '{}')`,
      'party_types_valid',
    ],
    [
      'an unknown party type',
      `insert into organisations (tenant_id, legal_name_en, party_types) values ('${TENANT_A}', 'X', '{owner}')`,
      'party_types_valid',
    ],
    [
      'an unknown emirate',
      `insert into organisations (tenant_id, legal_name_en, party_types, emirate) values ('${TENANT_A}', 'X', '{developer}', 'doha')`,
      'emirate_valid',
    ],
    [
      'an organisation that is its own parent',
      `update organisations set parent_org_id = id where id = '${A.organisation}'`,
      'not_own_parent',
    ],
    [
      'a blank organisation name',
      `insert into organisations (tenant_id, legal_name_en, party_types) values ('${TENANT_A}', '  ', '{developer}')`,
      'not_blank',
    ],
    [
      'an unknown participant status',
      `update participants set status = 'pending' where id = '${A.participant}'`,
      'status_valid',
    ],
    ['an unknown locale', `update users set locale = 'fr' where id = '${A.user}'`, 'locale_valid'],
    [
      'a malformed role key',
      `insert into project_member_roles (tenant_id, project_member_id, role_key) values ('${TENANT_A}', '${A.projectMember}', 'Bad Key')`,
      'role_key_format',
    ],
    [
      'non-object ABAC conditions',
      `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions) values ('${TENANT_A}', '${A.projectMember}', 'ok', '[]')`,
      'abac_is_object',
    ],
    [
      'a version below 1',
      `update organisations set version = 0 where id = '${A.organisation}'`,
      'version_positive',
    ],
  ])('rejects %s', async (_label, statement, pattern) => {
    await expect(adminPool.query(statement)).rejects.toThrow(pattern);
  });

  it('a login identity is unique within a tenant but may repeat across tenants', async () => {
    const sameTenant = adminPool.query(
      `insert into users (tenant_id, display_name, identity_id) values ($1, 'Dup', '${IDENTITIES['A']}')`,
      [TENANT_A],
    );
    const otherTenant = adminPool.query(
      `insert into users (tenant_id, display_name, identity_id) values ($1, 'Same person', '${IDENTITIES['A']}') returning id`,
      [TENANT_B],
    );

    await expect(sameTenant).rejects.toThrow('users_tenant_id_identity_id_unique');
    await expect(otherTenant).resolves.toBeDefined();
  });
});

describe('tenancy services against the real database', () => {
  const logger = createFakeLogger().logger;
  const organisationRepository = new OrganisationRepository();
  const userRepository = new UserRepository();
  const participantRepository = new ParticipantRepository();
  const memberRepository = new ProjectMemberRepository();
  const contextA = { tenantId: TENANT_A, actorUserId: A.user };
  const contextB = { tenantId: TENANT_B, actorUserId: B.user };

  const organisationsService = () =>
    new OrganisationService(database, organisationRepository, logger);
  const usersService = () =>
    createUserService(database, logger, {
      users: userRepository,
      organisations: organisationRepository,
    });
  const participantsService = () =>
    new ParticipantService(
      database,
      participantRepository,
      organisationRepository,
      realProjectStages(),
      new Outbox(),
      logger,
    );
  const membersService = () =>
    new ProjectMemberService(
      database,
      memberRepository,
      participantRepository,
      userRepository,
      logger,
    );

  it('creates, reads and optimistically updates an organisation', async () => {
    const created = await organisationsService().create(contextA, {
      legalNameEn: 'Gulf Consultants',
      legalNameAr: 'الخليج للاستشارات',
      partyTypes: ['lead_consultant'],
      emirate: 'dubai',
      licenceExpiry: '2027-03-31',
    });

    expect(created).toMatchObject({
      version: 1,
      legalNameAr: 'الخليج للاستشارات',
      licenceExpiry: '2027-03-31',
    });

    const updated = await organisationsService().update(contextA, created.id, {
      legalNameEn: 'Gulf Consultants LLC',
      partyTypes: ['lead_consultant', 'main_contractor'],
      expectedVersion: 1,
    });
    expect(updated).toMatchObject({
      version: SECOND_VERSION,
      legalNameEn: 'Gulf Consultants LLC',
      updatedAt: expect.any(String) as unknown,
    });

    await expect(
      organisationsService().update(contextA, created.id, {
        legalNameEn: 'Stale',
        partyTypes: ['lead_consultant'],
        expectedVersion: 1,
      }),
    ).rejects.toMatchObject({ rule: 'STALE_VERSION', code: 'STALE_VERSION' });
  });

  it("hides tenant A's organisation from tenant B as if it did not exist", async () => {
    await expect(organisationsService().get(contextB, A.organisation)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    const listedByB = await organisationsService().list(contextB);
    expect(listedByB.every((organisation) => organisation.tenantId === TENANT_B)).toBe(true);
  });

  it('records a subcontractor but never gives it a user (L-061)', async () => {
    const users = usersService();
    const organisation = await organisationsService().create(contextA, {
      legalNameEn: 'Sub Works LLC',
      partyTypes: ['domestic_subcontractor'],
    });
    const person = await createLinkedUser(users, contextA, {
      displayName: 'Sami',
      subject: 'c1c1c1c1-0000-4000-8000-0000000000bb',
      organisationId: A.organisation,
    });

    await expect(
      users.addMembership(contextA, { userId: person.id, organisationId: organisation.id }),
    ).rejects.toMatchObject({ rule: 'RECORD_ONLY_PARTICIPANT' });
    await expect(
      participantsService().invite(contextA, {
        projectId: A.project,
        organisationId: organisation.id,
        partyType: 'domestic_subcontractor',
        accessMode: 'user',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    const participant = await participantsService().invite(contextA, {
      projectId: A.project,
      organisationId: organisation.id,
      partyType: 'domestic_subcontractor',
    });
    expect(participant).toMatchObject({ accessMode: 'record_only' });
    await expect(
      membersService().addMember(contextA, { participantId: participant.id, userId: A.otherUser }),
    ).rejects.toMatchObject({ rule: 'RECORD_ONLY_PARTICIPANT' });
  });

  it('runs the participant lifecycle and seats a member with a role', async () => {
    const users = usersService();
    const organisation = await organisationsService().create(contextA, {
      legalNameEn: 'Early Works LLC',
      partyTypes: ['enabling_contractor'],
    });
    const person = await createLinkedUser(users, contextA, {
      displayName: 'Omar',
      subject: 'c1c1c1c1-0000-4000-8000-0000000000aa',
      organisationId: A.organisation,
    });
    await users.addMembership(contextA, {
      userId: person.id,
      organisationId: organisation.id,
      jobTitle: 'Foreman',
    });
    await expect(
      users.addMembership(contextA, { userId: person.id, organisationId: organisation.id }),
    ).rejects.toMatchObject({ rule: 'DUPLICATE' });

    const participant = await participantsService().invite(contextA, {
      projectId: A.project,
      organisationId: organisation.id,
      partyType: 'enabling_contractor',
    });
    expect(participant).toMatchObject({ status: 'invited', invitedBy: A.user });
    await expect(
      membersService().addMember(contextA, { participantId: participant.id, userId: person.id }),
    ).rejects.toMatchObject({ rule: 'PARTICIPANT_NOT_ACTIVE' });

    const accepted = await participantsService().accept(contextA, participant.id);
    const announced = await adminPool.query(
      `select project_id, payload, aggregate_version from outbox_event
       where event_type = 'participant.activated.v1' and aggregate_id = $1`,
      [participant.id],
    );
    expect(announced.rows).toEqual([
      {
        project_id: A.project,
        payload: { participant_id: participant.id, organisation_id: organisation.id },
        aggregate_version: String(accepted.version),
      },
    ]);
    const member = await membersService().addMember(contextA, {
      participantId: participant.id,
      userId: person.id,
    });
    expect(member.projectId).toBe(A.project);
    const role = await membersService().assignRole(contextA, {
      projectMemberId: member.id,
      roleKey: 'foreman',
      abacConditions: { disciplines: ['MEP'], locations: 'all' },
    });
    expect(role.abacConditions).toEqual({ disciplines: ['MEP'], locations: 'all' });

    await expect(
      membersService().addMember(contextA, { participantId: participant.id, userId: A.otherUser }),
    ).rejects.toMatchObject({ rule: 'NOT_IN_ORGANISATION' });
    await expect(participantsService().accept(contextA, participant.id)).rejects.toMatchObject({
      rule: 'ILLEGAL_TRANSITION',
    });
    await expect(
      participantsService().invite(contextA, {
        projectId: A.project,
        organisationId: organisation.id,
        partyType: 'enabling_contractor',
      }),
    ).rejects.toMatchObject({ rule: 'DUPLICATE' });
    expect(await participantsService().suspend(contextA, participant.id)).toMatchObject({
      status: 'suspended',
    });
    expect(await participantsService().remove(contextA, participant.id)).toMatchObject({
      status: 'removed',
    });
    // Only becoming active is announced: not the suspension, not the removal.
    const announcements = await adminPool.query(
      `select 1 from outbox_event
       where event_type = 'participant.activated.v1' and aggregate_id = $1`,
      [participant.id],
    );
    expect(announcements.rows).toHaveLength(1);

    // A removed participant keeps its history and may be re-invited; two live duplicates still fail.
    const reinvite = {
      projectId: A.project,
      organisationId: organisation.id,
      partyType: 'enabling_contractor',
    };
    const second = await participantsService().invite(contextA, reinvite);
    expect(second).toMatchObject({ status: 'invited' });
    expect(second.id).not.toBe(participant.id);
    await expect(participantsService().invite(contextA, reinvite)).rejects.toMatchObject({
      rule: 'DUPLICATE',
      code: 'CONFLICT',
    });
  });

  it('lets a company log in where it may, and gives nothing on a project where it is on record only', async () => {
    const users = usersService();
    const organisation = await organisationsService().create(contextA, {
      legalNameEn: 'Two Hats LLC',
      partyTypes: ['main_contractor', 'domestic_subcontractor'],
    });
    const person = await createLinkedUser(users, contextA, {
      displayName: 'Hadi',
      subject: 'c1c1c1c1-0000-4000-8000-0000000000bc',
      organisationId: A.organisation,
    });
    await users.addMembership(contextA, { userId: person.id, organisationId: organisation.id });
    const participant = await participantsService().invite(contextA, {
      projectId: A.project,
      organisationId: organisation.id,
      partyType: 'domestic_subcontractor',
    });

    expect(participant.accessMode).toBe('record_only');
    await expect(
      membersService().addMember(contextA, { participantId: participant.id, userId: person.id }),
    ).rejects.toMatchObject({ rule: 'RECORD_ONLY_PARTICIPANT' });
    // No seat means no role and no scope on the project: nothing to see.
    const seats = await adminPool.query<{ count: string }>(
      'select count(*) from project_members where user_id = $1',
      [person.id],
    );
    expect(seats.rows[0]?.count).toBe('0');
  });

  it('tenant B cannot invite tenant A organisations or projects (ids in the body: 422, never 404)', async () => {
    await expect(
      participantsService().invite(contextB, {
        projectId: A.project,
        organisationId: B.organisation,
        partyType: 'lead_consultant',
      }),
    ).rejects.toMatchObject({ rule: 'REFERENCE_INVALID', status: 422 });
    await expect(
      participantsService().invite(contextB, {
        projectId: B.project,
        organisationId: A.organisation,
        partyType: 'lead_consultant',
      }),
    ).rejects.toMatchObject({ rule: 'REFERENCE_INVALID', status: 422 });
  });

  it('refuses an organisation parent cycle', async () => {
    const parent = await organisationsService().create(contextA, {
      legalNameEn: 'Parent',
      partyTypes: ['developer'],
    });
    const child = await organisationsService().create(contextA, {
      legalNameEn: 'Child',
      partyTypes: ['developer'],
      parentOrgId: parent.id,
    });

    await expect(
      organisationsService().update(contextA, parent.id, {
        legalNameEn: 'Parent',
        partyTypes: ['developer'],
        parentOrgId: child.id,
        expectedVersion: 1,
      }),
    ).rejects.toMatchObject({ rule: 'PARENT_CYCLE' });
  });
});
