import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fillInstallationLists } from '../src/installation-setup/installation-lists.js';
import { inviteFirstAdministrator } from '../src/modules/tenancy/provisioning/first-administrator.js';
import { UserService } from '../src/modules/tenancy/services/user.service.js';
import { createVerifiedSignIn } from '../src/platform/auth/verified-sign-in.js';
import { deliverCompanyNotices } from './support/company-notices.js';
import {
  Browser,
  closeAuthApps,
  ISSUER,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import {
  type EmptyInstallation,
  type EmptyInstallations,
  startEmptyInstallations,
} from './support/empty-installation.js';
import { createFakeLogger } from './support/tenancy-fakes.js';
import { createUserService } from './support/user-linking.js';

/**
 * A real installation from an empty database to a worker on a site roster, through the routes and
 * real sign-ins only; then what each route refuses.
 */
let installations: EmptyInstallations;
let installation: EmptyInstallation;
let app: StartedAuthApp;
let admin: pg.Pool;

interface Signed {
  readonly browser: Browser;
  readonly userId: string;
}
interface Issued {
  readonly link?: string;
}

let hostAdmin: Signed;
let colleague: Signed;
let contractorAdmin: Signed;
let hostCompany: string;
let contractor: string;
let projectId: string;
let contractorParticipant: string;
let keeperSeat: string;
let keeper: Signed;

const rows = async (text: string, values: unknown[] = []): Promise<Record<string, unknown>[]> =>
  (await admin.query<Record<string, unknown>>(text, values)).rows;

const headers = () => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  'idempotency-key': `"${randomUUID()}"`,
});
const get = (who: Signed, path: string) => who.browser.request('GET', `/api/v1${path}`);
const post = (who: Signed, path: string, body: object = {}) =>
  who.browser.request('POST', `/api/v1${path}`, headers(), undefined, body);
const del = (who: Signed, path: string) =>
  who.browser.request('DELETE', `/api/v1${path}`, headers());

async function made<T>(who: Signed, path: string, body: object = {}): Promise<T> {
  const response = await post(who, path, body);
  expect(response.statusCode, `${path} ${response.body}`).toBe(201);
  return response.json<T>();
}

const address = () => `p${randomUUID().slice(0, 8)}@example.test`;

async function signIn(token: string, email: string): Promise<Signed> {
  const subject = randomUUID();
  const user = await app.app
    .get(UserService)
    .acceptInvitation(
      createVerifiedSignIn({ issuer: ISSUER, subject, verifiedAddress: email }),
      token,
    );
  const browser = new Browser(app);
  await browser.signIn(subject);
  return { browser, userId: user.id };
}

async function invited(by: Signed, companyId: string, role?: string): Promise<Signed> {
  const email = address();
  const issued = await made<Issued>(by, `/companies/${companyId}/invitations`, {
    displayName: email.split('@')[0],
    email,
    ...(role === undefined ? {} : { companyRole: role }),
  });
  return signIn(issued.link?.split('#')[1] ?? '', email);
}

beforeAll(async () => {
  installations = await startEmptyInstallations();
  installation = await installations.create();
  admin = installation.admin;
  const email = address();
  const first = await inviteFirstAdministrator(
    {
      owner: installation.owner,
      users: createUserService(installation.app, createFakeLogger().logger),
    },
    {
      companyName: 'Host Developments',
      partyType: 'developer',
      displayName: 'First Admin',
      address: email,
    },
  );
  hostCompany = first.organisationId;
  await fillInstallationLists({
    owner: installation.owner,
    app: installation.app,
    execute: true,
    logger: createFakeLogger().logger,
  });
  app = await startAuthApp(
    {
      CRYPTO_KEY_PROVIDER: 'development',
      CRYPTO_DEV_ROOT_KEY: Buffer.alloc(32, 9).toString('base64'),
    },
    undefined,
    installation.app,
  );
  hostAdmin = await signIn(first.token, email);
});

afterAll(async () => {
  await closeAuthApps();
  await installation.close();
  await installations.stop();
});

describe('setting up an installation through its routes', () => {
  it('creates a project hosted by the host company', async () => {
    const project = await made<{ id: string; stage: string }>(hostAdmin, '/project-register', {
      name: 'Marina Tower',
      code: 'MT01',
    });
    projectId = project.id;

    const listed = await get(hostAdmin, `/project-register/${projectId}/participants`);
    expect(listed.json()).toMatchObject({
      data: [
        { organisationId: hostCompany, partyType: 'developer', status: 'active', isHost: true },
      ],
    });
  });

  it('appoints a contractor, which counts once its administrator has signed in', async () => {
    contractor = (
      await made<{ id: string }>(hostAdmin, '/companies', {
        legalNameEn: 'Gulf Build',
        legalNameAr: 'الخليج للبناء',
        partyTypes: ['main_contractor'],
      })
    ).id;
    const appointment = await made<{ participantId: string; status: string; waitingFor: string }>(
      hostAdmin,
      `/project-register/${projectId}/participants`,
      { organisationId: contractor, partyType: 'main_contractor' },
    );
    contractorParticipant = appointment.participantId;
    expect(appointment).toMatchObject({ status: 'invited', waitingFor: 'acceptance' });
    const early = await post(
      hostAdmin,
      `/project-register/${projectId}/participants/${contractorParticipant}/activation`,
    );
    expect(early.statusCode, early.body).toBe(409);

    contractorAdmin = await invited(hostAdmin, contractor, 'organisation_admin');
    const waiting = await get(hostAdmin, `/project-register/${projectId}/participants`);
    expect(waiting.json()).toMatchObject({
      data: expect.arrayContaining([
        expect.objectContaining({
          organisationId: contractor,
          organisationName: 'Gulf Build',
          organisationNameAr: 'الخليج للبناء',
          waitingFor: 'activation',
        }),
      ]) as unknown,
    });
    const active = await made<{ status: string; waitingFor: null }>(
      hostAdmin,
      `/project-register/${projectId}/participants/${contractorParticipant}/activation`,
    );

    expect(active).toMatchObject({ status: 'active', waitingFor: null });
  });

  it("lets the contractor's administrator seat a person, who can then add a worker", async () => {
    keeper = await invited(contractorAdmin, contractor);
    const seat = await made<{ projectMemberId: string; roles: string[] }>(
      contractorAdmin,
      `/project-register/${projectId}/participants/${contractorParticipant}/members`,
      { userId: keeper.userId, roles: [{ roleKey: 'timekeeper_hr' }] },
    );
    keeperSeat = seat.projectMemberId;
    expect(seat.roles).toEqual(['timekeeper_hr']);
    await keeper.browser.signIn(
      String(
        (
          await rows(
            'select subject from identity join users using (identity_id) where users.id = $1',
            [keeper.userId],
          )
        )[0]?.['subject'],
      ),
    );

    const response = await post(keeper, `/projects/${projectId}/people`, {
      fullName: 'Site Worker',
      tradeCode: 'mason',
      fromDate: '2027-01-10',
      status: 'planned',
    });

    expect(response.statusCode, response.body).toBe(201);
  });

  it('gives and takes a role, and audits each step', async () => {
    const path = `/project-register/${projectId}/members/${keeperSeat}/roles`;

    const refused = await post(contractorAdmin, path, { roleKey: 'site_engineer' });
    expect(refused.statusCode, refused.body).toBe(422);
    const given = await made<{ roles: string[] }>(contractorAdmin, path, {
      roleKey: 'site_engineer',
      abacConditions: { disciplines: 'all', locations: 'all' },
    });
    const taken = await del(contractorAdmin, `${path}/site_engineer`);

    expect(given.roles).toEqual(['site_engineer', 'timekeeper_hr']);
    expect(taken.statusCode, taken.body).toBe(200);
    const actions = (await rows('select action from audit_event')).map((row) => row['action']);
    expect(actions).toEqual(
      expect.arrayContaining([
        'project.created',
        'participant.appointed',
        'participant.activated',
        'project_member.seated',
        'project_role.assigned',
        'project_role.removed',
      ]),
    );
  });

  it('makes a company that is on record only active at once, and seats nobody in it', async () => {
    const supplier = (
      await made<{ id: string }>(hostAdmin, '/companies', {
        legalNameEn: 'Sand Supply',
        partyTypes: ['supplier'],
      })
    ).id;

    const appointment = await made<{ participantId: string; status: string }>(
      hostAdmin,
      `/project-register/${projectId}/participants`,
      { organisationId: supplier, partyType: 'supplier' },
    );
    const response = await post(
      hostAdmin,
      `/project-register/${projectId}/participants/${appointment.participantId}/members`,
      { userId: contractorAdmin.userId, roles: [{ roleKey: 'timekeeper_hr' }] },
    );

    expect(appointment.status).toBe('active');
    expect(response.statusCode, response.body).toBe(422);
    expect(response.json<{ detail: string }>().detail).toBe('A record-only party has no users.');
  });
});

describe('what project set-up refuses', () => {
  const members = () =>
    `/project-register/${projectId}/participants/${contractorParticipant}/members`;
  const roles = () => `/project-register/${projectId}/members/${keeperSeat}/roles`;

  it('a second project with the same code', async () => {
    const response = await post(hostAdmin, '/project-register', { name: 'Other', code: 'MT01' });

    expect(response.statusCode, response.body).toBe(409);
  });

  it("a host company's administrator who is not the installation's", async () => {
    colleague = await invited(hostAdmin, hostCompany, 'organisation_admin');

    const response = await post(colleague, '/project-register', { name: 'Mine', code: 'MINE' });

    expect([403, 404]).toContain(response.statusCode);
  });

  it.each([
    ['a role that does not exist', 'site_wizard'],
    ['a company role', 'tenant_admin'],
    ['a role of another class of party', 'developer_representative'],
  ])('%s', async (_what, roleKey) => {
    const response = await post(contractorAdmin, roles(), { roleKey });

    expect(response.statusCode, response.body).toBe(422);
  });

  it('a person who is not of the company, and seats nobody', async () => {
    const response = await post(contractorAdmin, members(), {
      userId: colleague.userId,
      roles: [{ roleKey: 'timekeeper_hr' }],
    });

    expect(response.statusCode, response.body).toBe(422);
  });

  it('a seating with one bad role, leaving no seat behind', async () => {
    const person = await invited(contractorAdmin, contractor);

    const response = await post(contractorAdmin, members(), {
      userId: person.userId,
      roles: [{ roleKey: 'timekeeper_hr' }, { roleKey: 'site_wizard' }],
    });

    expect(response.statusCode, response.body).toBe(422);
    expect(await rows('select 1 from project_members where user_id = $1', [person.userId])).toEqual(
      [],
    );
  });

  it('a project, participant or member named under the wrong project', async () => {
    const other = await made<{ id: string }>(hostAdmin, '/project-register', {
      name: 'Second',
      code: 'SC02',
    });

    for (const response of [
      await get(hostAdmin, `/project-register/${randomUUID()}/participants`),
      await get(
        hostAdmin,
        `/project-register/${other.id}/participants/${contractorParticipant}/members`,
      ),
      await post(hostAdmin, `/project-register/${other.id}/members/${keeperSeat}/roles`, {
        roleKey: 'site_engineer',
      }),
      await del(
        hostAdmin,
        `/project-register/${other.id}/members/${keeperSeat}/roles/timekeeper_hr`,
      ),
    ]) {
      expect(response.statusCode, response.body).toBe(404);
    }
  });
});

describe('who seats whom (RULINGS 32)', () => {
  let rivalAdmin: Signed;
  let rival: string;
  let rivalParticipant: string;
  let rivalSeat: string;
  let elsewhere: string;
  let hostParticipant: string;

  const participants = (project: string) => `/project-register/${project}/participants`;
  const membersOf = (participant: string, project = projectId) =>
    `${participants(project)}/${participant}/members`;
  const seatPath = (seat: string) => `/project-register/${projectId}/members/${seat}`;
  const engineer = {
    roleKey: 'site_engineer',
    abacConditions: { disciplines: 'all', locations: 'all' },
  };
  const liveSeat = async (seat: string) =>
    (await rows('select 1 from project_members where id = $1 and deleted_at is null', [seat]))
      .length === 1;

  /** A person of a company, invited by its administrator and seated by them. */
  async function seated(by: Signed, companyId: string, participant: string) {
    const person = await invited(by, companyId);
    const seat = await made<{ projectMemberId: string }>(by, membersOf(participant), {
      userId: person.userId,
      roles: [{ roleKey: 'timekeeper_hr' }],
    });
    return { ...person, seat: seat.projectMemberId };
  }

  beforeAll(async () => {
    rival = (
      await made<{ id: string }>(hostAdmin, '/companies', {
        legalNameEn: 'Desert Build',
        partyTypes: ['enabling_contractor'],
      })
    ).id;
    rivalAdmin = await invited(hostAdmin, rival, 'organisation_admin');
    rivalParticipant = (
      await made<{ participantId: string }>(hostAdmin, participants(projectId), {
        organisationId: rival,
        partyType: 'enabling_contractor',
      })
    ).participantId;
    rivalSeat = (await seated(rivalAdmin, rival, rivalParticipant)).seat;
    elsewhere = (
      await made<{ id: string }>(hostAdmin, '/project-register', { name: 'Third', code: 'TD03' })
    ).id;
    const listed = (await get(hostAdmin, participants(projectId))).json<{
      data: { participantId: string; isHost: boolean }[];
    }>();
    hostParticipant = listed.data.find((row) => row.isHost)?.participantId ?? '';
  });

  it("lets the host administrator seat a company's administrator", async () => {
    const seat = await made<{ roles: string[] }>(hostAdmin, membersOf(contractorParticipant), {
      userId: contractorAdmin.userId,
      roles: [{ roleKey: 'timekeeper_hr' }],
    });

    expect(seat.roles).toEqual(['timekeeper_hr']);
  });

  it("keeps the host administrator from a company's ordinary person", async () => {
    const person = await invited(rivalAdmin, rival);

    const answers = [
      await post(hostAdmin, membersOf(rivalParticipant), {
        userId: person.userId,
        roles: [{ roleKey: 'timekeeper_hr' }],
      }),
      await post(hostAdmin, `${seatPath(rivalSeat)}/roles`, engineer),
      await del(hostAdmin, `${seatPath(rivalSeat)}/roles/timekeeper_hr`),
    ];

    expect(answers.map((answer) => answer.statusCode)).toEqual([403, 403, 403]);
    expect(await rows('select 1 from project_members where user_id = $1', [person.userId])).toEqual(
      [],
    );
  });

  it("shows a company's administrator their own company and projects only", async () => {
    const projects = await get(contractorAdmin, '/project-register');
    const companies = await get(contractorAdmin, participants(projectId));

    expect(projects.json<{ data: { id: string }[] }>().data.map((row) => row.id)).toEqual([
      projectId,
    ]);
    expect(
      companies
        .json<{ data: { organisationId: string }[] }>()
        .data.map((row) => row.organisationId),
    ).toEqual([contractor]);
  });

  it("refuses a company's administrator on another company", async () => {
    const answers = [
      await get(contractorAdmin, membersOf(rivalParticipant)),
      await post(contractorAdmin, membersOf(rivalParticipant), {
        userId: contractorAdmin.userId,
        roles: [{ roleKey: 'timekeeper_hr' }],
      }),
      await post(contractorAdmin, `${seatPath(rivalSeat)}/roles`, engineer),
      await del(contractorAdmin, `${seatPath(rivalSeat)}/roles/timekeeper_hr`),
      await del(contractorAdmin, seatPath(rivalSeat)),
    ];

    expect(answers.map((answer) => answer.statusCode)).toEqual([404, 404, 404, 404, 404]);
    expect(await liveSeat(rivalSeat)).toBe(true);
  });

  it('refuses a company administrator on a project without their company', async () => {
    const answers = [
      await get(contractorAdmin, participants(elsewhere)),
      await get(contractorAdmin, membersOf(contractorParticipant, elsewhere)),
    ];

    expect(answers.map((answer) => answer.statusCode)).toEqual([404, 404]);
  });

  it("leaves projects and appointments to the host's administrator", async () => {
    const answers = [
      await post(contractorAdmin, '/project-register', { name: 'Theirs', code: 'TH01' }),
      await post(contractorAdmin, participants(projectId), {
        organisationId: rival,
        partyType: 'enabling_contractor',
      }),
      await post(contractorAdmin, `${participants(projectId)}/${rivalParticipant}/activation`),
    ];

    // Refused as hidden or as forbidden, and nothing is written.
    for (const answer of answers) expect([403, 404]).toContain(answer.statusCode);
    expect(await rows(`select 1 from projects where code = 'TH01'`)).toEqual([]);
  });

  it('gives a company administrator no say over their own roles or another administrator', async () => {
    const second = await invited(contractorAdmin, contractor, 'organisation_admin');
    const [own] = await rows(
      'select id from project_members where user_id = $1 and deleted_at is null',
      [contractorAdmin.userId],
    );

    const answers = [
      await post(contractorAdmin, `${seatPath(String(own?.['id']))}/roles`, engineer),
      await del(contractorAdmin, `${seatPath(String(own?.['id']))}/roles/timekeeper_hr`),
      await del(contractorAdmin, seatPath(String(own?.['id']))),
      await post(contractorAdmin, membersOf(contractorParticipant), {
        userId: second.userId,
        roles: [{ roleKey: 'timekeeper_hr' }],
      }),
    ];

    expect(answers.map((answer) => answer.statusCode)).toEqual([403, 403, 403, 403]);
  });

  it('lets the host take any seat away, and tells that company', async () => {
    const person = await seated(rivalAdmin, rival, rivalParticipant);

    const response = await del(hostAdmin, seatPath(person.seat));

    expect(response.statusCode, response.body).toBe(200);
    expect(await liveSeat(person.seat)).toBe(false);
    await deliverCompanyNotices({ admin, database: installation.app }, rival);
    const told = await rows(
      `select recipient_user_id from notification
        where record_id = $1 and type_key = 'tenancy.seat_removed_by_host'`,
      [rival],
    );
    expect(told).toEqual([{ recipient_user_id: rivalAdmin.userId }]);
  });

  it('keeps a company administrator from stranding a review step; the host may', async () => {
    const person = await seated(rivalAdmin, rival, rivalParticipant);
    await admin.query(
      `insert into work_item (tenant_id, project_id, owner_org_id, owner_user_id, instance_class,
                              instance_id, step_id, step_key, record_type, record_id)
       select tenant_id, project_id, $2, user_id, 'PRV', gen_random_uuid(), gen_random_uuid(),
              'review', 'submittal', gen_random_uuid()
         from project_members where id = $1`,
      [person.seat, rival],
    );

    const own = await del(rivalAdmin, seatPath(person.seat));
    const host = await del(hostAdmin, seatPath(person.seat));

    expect([own.statusCode, host.statusCode]).toEqual([409, 200]);
  });

  const surveyor = {
    roleKey: 'quantity_surveyor',
    abacConditions: { disciplines: 'all', locations: 'all' },
  };

  it('gives no money role to a person of another company through the host', async () => {
    const head = await invited(rivalAdmin, rival, 'organisation_admin');
    const refusedSeat = await post(hostAdmin, membersOf(rivalParticipant), {
      userId: head.userId,
      roles: [surveyor],
    });
    const seat = await made<{ projectMemberId: string }>(hostAdmin, membersOf(rivalParticipant), {
      userId: head.userId,
      roles: [{ roleKey: 'timekeeper_hr' }],
    });
    const roles = `${seatPath(seat.projectMemberId)}/roles`;

    const byHost = await post(hostAdmin, roles, surveyor);
    const byThemselves = await post(head, roles, surveyor);
    const byColleague = await post(rivalAdmin, roles, surveyor);
    // Anything else about an administrator stays with the host.
    const other = await post(rivalAdmin, roles, engineer);

    expect(
      [refusedSeat, byHost, byThemselves, byColleague, other].map((answer) => answer.statusCode),
    ).toEqual([403, 403, 403, 201, 403]);
  });

  it('takes no single role from the one person an open review step waits for', async () => {
    const person = await seated(rivalAdmin, rival, rivalParticipant);
    await admin.query(
      `insert into work_item (tenant_id, project_id, owner_org_id, owner_user_id, instance_class,
                              instance_id, step_id, step_key, record_type, record_id)
       select tenant_id, project_id, $2, user_id, 'PRV', gen_random_uuid(), gen_random_uuid(),
              'review', 'submittal', gen_random_uuid()
         from project_members where id = $1`,
      [person.seat, rival],
    );

    const response = await del(rivalAdmin, `${seatPath(person.seat)}/roles/timekeeper_hr`);

    expect(response.statusCode, response.body).toBe(409);
  });

  const assignable = (participant: string, userId: string) =>
    `${membersOf(participant).replace(/members$/, 'assignable-roles')}?userId=${userId}`;

  it('offers exactly roles that the write then accepts, each of them', async () => {
    const person = await invited(rivalAdmin, rival);
    const head = await invited(rivalAdmin, rival, 'organisation_admin');
    const offered = async (by: Signed, userId: string) => {
      const answer = await get(by, assignable(rivalParticipant, userId));
      expect(answer.statusCode, answer.body).toBe(200);
      return answer.json<{
        data: { roleKey: string; needsDisciplines: boolean; needsLocations: boolean }[];
      }>().data;
    };
    const conditionsOf = (role: { needsDisciplines: boolean; needsLocations: boolean }) => ({
      ...(role.needsDisciplines ? { disciplines: 'all' } : {}),
      ...(role.needsLocations ? { locations: 'all' } : {}),
    });

    const forPerson = await offered(rivalAdmin, person.userId);
    expect(forPerson.length).toBeGreaterThan(10);
    const [first, ...rest] = forPerson;
    if (first === undefined) throw new Error('Nothing was offered.');
    const seat = await made<{ projectMemberId: string }>(rivalAdmin, membersOf(rivalParticipant), {
      userId: person.userId,
      roles: [{ roleKey: first.roleKey, abacConditions: conditionsOf(first) }],
    });
    for (const role of rest) {
      const given = await post(rivalAdmin, `${seatPath(seat.projectMemberId)}/roles`, {
        roleKey: role.roleKey,
        abacConditions: conditionsOf(role),
      });
      expect(given.statusCode, `${role.roleKey}: ${given.body}`).toBe(201);
    }
    expect(await offered(rivalAdmin, person.userId)).toEqual([]);

    // The host gives a company's administrator no money role; their colleague gives only those.
    const byHost = await offered(hostAdmin, head.userId);
    const byColleague = await offered(rivalAdmin, head.userId);
    const keys = (roles: { roleKey: string }[]) => roles.map((role) => role.roleKey);
    expect(keys(byHost)).not.toContain('quantity_surveyor');
    expect(keys(byColleague)).toContain('quantity_surveyor');
    expect(keys(byHost).filter((key) => keys(byColleague).includes(key))).toEqual([]);
    expect(await offered(hostAdmin, person.userId)).toEqual([]);
    expect(await offered(rivalAdmin, rivalAdmin.userId)).toEqual([]);
  });

  it('says on each seat what the caller may do to it', async () => {
    const person = await seated(rivalAdmin, rival, rivalParticipant);
    const seenBy = async (by: Signed) => {
      const answer = await get(by, membersOf(rivalParticipant));
      expect(answer.statusCode, answer.body).toBe(200);
      return answer
        .json<{ data: { projectMemberId: string }[] }>()
        .data.find((row) => row.projectMemberId === person.seat);
    };

    expect(await seenBy(rivalAdmin)).toMatchObject({
      mayGiveRole: true,
      removableRoles: ['timekeeper_hr'],
      mayUnseat: true,
    });
    expect(await seenBy(hostAdmin)).toMatchObject({
      mayGiveRole: false,
      removableRoles: [],
      mayUnseat: true,
    });
  });

  it('offers a company nothing that would strand a review step; the host may still unseat', async () => {
    const person = await seated(rivalAdmin, rival, rivalParticipant);
    await admin.query(
      `insert into work_item (tenant_id, project_id, owner_org_id, owner_user_id, instance_class,
                              instance_id, step_id, step_key, record_type, record_id)
       select tenant_id, project_id, $2, user_id, 'PRV', gen_random_uuid(), gen_random_uuid(),
              'review', 'submittal', gen_random_uuid()
         from project_members where id = $1`,
      [person.seat, rival],
    );
    const seenBy = async (by: Signed) =>
      (await get(by, `${membersOf(rivalParticipant)}?limit=100`))
        .json<{ data: { projectMemberId: string }[] }>()
        .data.find((row) => row.projectMemberId === person.seat);

    expect(await seenBy(rivalAdmin)).toMatchObject({ removableRoles: [], mayUnseat: false });
    expect(await seenBy(hostAdmin)).toMatchObject({ mayUnseat: true });
  });

  it('tells nothing about another company through the list of roles', async () => {
    const answers = [
      await get(contractorAdmin, assignable(rivalParticipant, rivalAdmin.userId)),
      await get(contractorAdmin, assignable(contractorParticipant, rivalAdmin.userId)),
    ];

    expect(answers.map((answer) => answer.statusCode)).toEqual([404, 404]);
  });

  it('lets a suspended company take access away and give none', async () => {
    const person = await seated(rivalAdmin, rival, rivalParticipant);
    await admin.query(`update participants set status = 'suspended' where organisation_id = $1`, [
      rival,
    ]);

    const given = await post(rivalAdmin, `${seatPath(person.seat)}/roles`, engineer);
    const role = await del(rivalAdmin, `${seatPath(person.seat)}/roles/timekeeper_hr`);
    const seat = await del(rivalAdmin, seatPath(person.seat));

    expect([given.statusCode, role.statusCode, seat.statusCode]).toEqual([403, 200, 200]);
  });

  it('lets the only administrator of the host seat themselves, and no longer once there are two', async () => {
    const own = {
      userId: hostAdmin.userId,
      roles: [{ roleKey: 'developer_representative' }],
    };
    const money = await post(hostAdmin, membersOf(hostParticipant), {
      userId: hostAdmin.userId,
      roles: [{ roleKey: 'developer_finance' }],
    });
    expect(money.statusCode, money.body).toBe(403);
    const seat = await made<{ projectMemberId: string }>(
      hostAdmin,
      membersOf(hostParticipant),
      own,
    );
    const more = await post(hostAdmin, `${seatPath(seat.projectMemberId)}/roles`, {
      roleKey: 'developer_management',
    });
    expect(more.statusCode, more.body).toBe(403);
    const gone = await del(hostAdmin, seatPath(seat.projectMemberId));
    expect(gone.statusCode, gone.body).toBe(200);
    const again = await made<{ projectMemberId: string }>(
      hostAdmin,
      membersOf(hostParticipant),
      own,
    );

    // A second administrator who can sign in ends the exception.
    await admin.query(
      `insert into organisation_member_roles (tenant_id, membership_id, role_key)
       select tenant_id, id, 'tenant_admin' from memberships where user_id = $1`,
      [colleague.userId],
    );
    const unseat = await del(hostAdmin, seatPath(again.projectMemberId));
    const reseat = await post(hostAdmin, membersOf(hostParticipant, elsewhere), own);

    expect(unseat.statusCode, unseat.body).toBe(403);
    expect([403, 404]).toContain(reseat.statusCode);
    expect(await liveSeat(again.projectMemberId)).toBe(true);
    // Another administrator may.
    const byOther = await del(colleague, seatPath(again.projectMemberId));
    expect(byOther.statusCode, byOther.body).toBe(200);
  });
});

describe('the official references of a project', () => {
  const path = () => `/project-register/${projectId}/references`;
  const references = {
    plotNumber: '613-123',
    area: 'Al Barsha South',
    permitReference: 'BP-2026-00123',
    registrationReference: null,
  };
  const put = (who: Signed, version: number | undefined, body: object = references) =>
    who.browser.request(
      'PUT',
      `/api/v1${path()}`,
      {
        ...headers(),
        ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
      },
      undefined,
      body,
    );
  let auditor: Signed;

  it('are empty until the host writes them', async () => {
    const response = await get(hostAdmin, path());

    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers.etag).toBe('"1"');
    expect(response.json()).toEqual({
      plotNumber: null,
      area: null,
      permitReference: null,
      registrationReference: null,
      rowVersion: 1,
    });
  });

  it('are written by the host administrator, trimmed, versioned and audited', async () => {
    const response = await put(hostAdmin, 1, { ...references, area: '  Al Barsha South ' });

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toEqual({ ...references, rowVersion: 2 });
    expect(response.headers.etag).toBe('"2"');
    const events = await rows(
      "select 1 from audit_event where action = 'project.references_changed' and record_id = $1",
      [projectId],
    );
    expect(events).toHaveLength(1);
  });

  it('refuses a change made on an older version, or on none', async () => {
    const stale = await put(hostAdmin, 1, { ...references, area: 'Elsewhere' });
    const unversioned = await put(hostAdmin, undefined);

    expect(stale.statusCode, stale.body).toBe(409);
    expect(unversioned.statusCode, unversioned.body).toBe(428);
    expect((await get(hostAdmin, path())).json()).toMatchObject({ area: references.area });
  });

  it('refuses an amount', async () => {
    const response = await put(hostAdmin, 2, { ...references, area: 'Bought for AED 4,500,000' });

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'MONEY_IN_TEXT' });
  });

  it.each([
    ['a blank value', { ...references, plotNumber: '  ' }],
    ['a field left out', { plotNumber: '1' }],
    ['a hidden direction mark', { ...references, permitReference: 'BP‮123' }],
    ['more than 100 characters', { ...references, registrationReference: 'x'.repeat(101) }],
  ])('refuses %s', async (_what, body) => {
    const response = await put(hostAdmin, 2, body);

    expect(response.statusCode, response.body).toBe(400);
  });

  it('are read, and never written, by an auditor and by a company on the project', async () => {
    auditor = await invited(hostAdmin, hostCompany);
    await rows(
      `insert into organisation_member_roles (tenant_id, membership_id, role_key)
       select tenant_id, id, 'read_only_auditor' from memberships
        where user_id = $1 and organisation_id = $2`,
      [auditor.userId, hostCompany],
    );

    for (const who of [auditor, contractorAdmin]) {
      const read = await get(who, path());
      expect(read.statusCode, read.body).toBe(200);
      expect(read.json()).toMatchObject({ plotNumber: references.plotNumber });
    }
    expect((await put(auditor, 2)).statusCode).toBe(403);
    expect((await put(contractorAdmin, 2)).statusCode).toBe(404);
  });

  it('are closed to a person without a company role, and to the host company’s own', async () => {
    expect((await get(keeper, path())).statusCode).toBe(404);
    expect((await put(keeper, 2)).statusCode).toBe(404);
    // An earlier step made `colleague` an administrator of the installation: this one is not.
    const ofTheCompany = await invited(hostAdmin, hostCompany, 'organisation_admin');
    expect((await get(ofTheCompany, path())).statusCode).toBe(404);
    expect((await put(ofTheCompany, 2)).statusCode).toBe(404);
    expect((await get(hostAdmin, path())).json()).toMatchObject({ rowVersion: 2 });
  });

  it('are closed to a company with no appointment, and hidden from another project’s', async () => {
    const farBuild = (
      await made<{ id: string }>(hostAdmin, '/companies', {
        legalNameEn: 'Far Build',
        partyTypes: ['main_contractor'],
      })
    ).id;
    const outsider = await invited(hostAdmin, farBuild, 'organisation_admin');
    expect((await get(outsider, path())).statusCode).toBe(403);

    const other = await made<{ id: string }>(hostAdmin, '/project-register', {
      name: 'Creek Tower',
      code: 'CT01',
    });
    await made(hostAdmin, `/project-register/${other.id}/participants`, {
      organisationId: farBuild,
      partyType: 'main_contractor',
    });

    expect((await get(outsider, path())).statusCode).toBe(404);
    expect((await put(outsider, 2)).statusCode).toBe(404);
  });
});
