import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fillInstallationLists } from '../src/installation-setup/installation-lists.js';
import { inviteFirstAdministrator } from '../src/modules/tenancy/provisioning/first-administrator.js';
import { UserService } from '../src/modules/tenancy/services/user.service.js';
import { createVerifiedSignIn } from '../src/platform/auth/verified-sign-in.js';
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
        partyTypes: ['main_contractor'],
      })
    ).id;
    const appointment = await made<{ participantId: string; status: string }>(
      hostAdmin,
      `/project-register/${projectId}/participants`,
      { organisationId: contractor, partyType: 'main_contractor' },
    );
    contractorParticipant = appointment.participantId;
    expect(appointment.status).toBe('invited');
    const early = await post(
      hostAdmin,
      `/project-register/${projectId}/participants/${contractorParticipant}/activation`,
    );
    expect(early.statusCode, early.body).toBe(409);

    contractorAdmin = await invited(hostAdmin, contractor, 'organisation_admin');
    const active = await made<{ status: string }>(
      hostAdmin,
      `/project-register/${projectId}/participants/${contractorParticipant}/activation`,
    );

    expect(active.status).toBe('active');
  });

  it('seats a person of the contractor, who can then add a worker to the roster', async () => {
    const keeper = await invited(contractorAdmin, contractor);
    const seat = await made<{ projectMemberId: string; roles: string[] }>(
      hostAdmin,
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

    const refused = await post(hostAdmin, path, { roleKey: 'site_engineer' });
    expect(refused.statusCode, refused.body).toBe(422);
    const given = await made<{ roles: string[] }>(hostAdmin, path, {
      roleKey: 'site_engineer',
      abacConditions: { disciplines: 'all', locations: 'all' },
    });
    const taken = await del(hostAdmin, `${path}/site_engineer`);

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

  it("another company's administrator, on every route", async () => {
    for (const response of [
      await get(contractorAdmin, '/project-register'),
      await post(contractorAdmin, '/project-register', { name: 'Theirs', code: 'TH01' }),
      await get(contractorAdmin, `/project-register/${projectId}/participants`),
      await post(contractorAdmin, `/project-register/${projectId}/participants`, {
        organisationId: contractor,
        partyType: 'main_contractor',
      }),
      await get(contractorAdmin, members()),
      await post(contractorAdmin, members(), {
        userId: contractorAdmin.userId,
        roles: [{ roleKey: 'project_manager' }],
      }),
      await post(contractorAdmin, roles(), { roleKey: 'project_manager' }),
      await del(contractorAdmin, `${roles()}/timekeeper_hr`),
    ]) {
      expect([403, 404]).toContain(response.statusCode);
    }
  });

  it("a host company's administrator who is not the installation's", async () => {
    colleague = await invited(hostAdmin, hostCompany, 'organisation_admin');

    const response = await post(colleague, '/project-register', { name: 'Mine', code: 'MINE' });

    expect([403, 404]).toContain(response.statusCode);
  });

  it('a role for oneself, seated or not', async () => {
    const [host] = (await get(hostAdmin, `/project-register/${projectId}/participants`))
      .json<{ data: { participantId: string; isHost: boolean }[] }>()
      .data.filter((row) => row.isHost);

    const response = await post(
      hostAdmin,
      `/project-register/${projectId}/participants/${host?.participantId ?? ''}/members`,
      { userId: hostAdmin.userId, roles: [{ roleKey: 'developer_representative' }] },
    );

    expect(response.statusCode, response.body).toBe(403);
    expect(
      await rows('select 1 from project_members where user_id = $1', [hostAdmin.userId]),
    ).toEqual([]);
  });

  it.each([
    ['a role that does not exist', 'site_wizard'],
    ['a company role', 'tenant_admin'],
    ['a role of another class of party', 'developer_representative'],
  ])('%s', async (_what, roleKey) => {
    const response = await post(hostAdmin, roles(), { roleKey });

    expect(response.statusCode, response.body).toBe(422);
  });

  it('a person who is not of the company, and seats nobody', async () => {
    const response = await post(hostAdmin, members(), {
      userId: colleague.userId,
      roles: [{ roleKey: 'timekeeper_hr' }],
    });

    expect(response.statusCode, response.body).toBe(422);
  });

  it('a seating with one bad role, leaving no seat behind', async () => {
    const person = await invited(contractorAdmin, contractor);

    const response = await post(hostAdmin, members(), {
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
