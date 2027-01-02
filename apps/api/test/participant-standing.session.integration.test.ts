import { randomUUID } from 'node:crypto';
import type { Participation } from '@pm/contracts';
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
import { deliverCompanyNotices } from './support/company-notices.js';
import {
  type EmptyInstallation,
  type EmptyInstallations,
  startEmptyInstallations,
} from './support/empty-installation.js';
import { createFakeLogger } from './support/tenancy-fakes.js';
import { createUserService } from './support/user-linking.js';

/**
 * Suspending a company on a project and taking it back, through signed-in sessions. The host is a
 * consultancy, so the client is an appointed company and can be the last one on a project.
 */
let installations: EmptyInstallations;
let installation: EmptyInstallation;
let app: StartedAuthApp;
let admin: pg.Pool;

interface Signed {
  readonly browser: Browser;
  readonly userId: string;
}

interface Company {
  readonly id: string;
  readonly administrator: Signed;
}

interface Appointed extends Company {
  readonly participantId: string;
}

let host: Signed;
let hostCompany: string;
let client: Company;
let secondClient: Company;
let builder: Company;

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
  const issued = await made<{ link: string }>(by, `/companies/${companyId}/invitations`, {
    displayName: email.split('@')[0],
    email,
    ...(role === undefined ? {} : { companyRole: role }),
  });
  return signIn(issued.link.split('#')[1] ?? '', email);
}

async function company(name: string, partyType: string): Promise<Company> {
  const { id } = await made<{ id: string }>(host, '/companies', {
    legalNameEn: name,
    partyTypes: [partyType],
  });
  return { id, administrator: await invited(host, id, 'organisation_admin') };
}

const participantsOf = (projectId: string) => `/project-register/${projectId}/participants`;

async function appoint(projectId: string, who: Company, partyType: string): Promise<Appointed> {
  const appointment = await made<Participation>(host, participantsOf(projectId), {
    organisationId: who.id,
    partyType,
  });
  expect(appointment.status).toBe('active');
  return { ...who, participantId: appointment.participantId };
}

/** A project with the client and the contractor on it, and whoever else is asked for. */
async function project() {
  const { id } = await made<{ id: string }>(host, '/project-register', {
    name: 'Tower',
    code: `T${randomUUID().slice(0, 6).toUpperCase()}`,
  });
  const owner = await appoint(id, client, 'developer');
  const contractor = await appoint(id, builder, 'main_contractor');
  const listed = (await get(host, participantsOf(id))).json<{ data: Participation[] }>().data;
  const hostParticipant = listed.find((one) => one.isHost)?.participantId ?? '';
  return { id, owner, contractor, hostParticipant };
}

const suspension = (projectId: string, participantId: string) =>
  `${participantsOf(projectId)}/${participantId}/suspension`;
const reinstatement = (projectId: string, participantId: string) =>
  `${participantsOf(projectId)}/${participantId}/reinstatement`;

const listedAs = async (who: Signed, projectId: string, participantId: string) =>
  (await get(who, participantsOf(projectId)))
    .json<{ data: Participation[] }>()
    .data.find((one) => one.participantId === participantId);

const statusOf = async (participantId: string) =>
  (await rows('select status from participants where id = $1', [participantId]))[0]?.['status'];

const auditOf = async (participantId: string) =>
  (
    await rows(
      `select action from audit_event
        where record_id = $1 and action in ('participant.suspended', 'participant.reinstated')
        order by seq`,
      [participantId],
    )
  ).map((row) => row['action']);

const eventsOf = async (participantId: string) =>
  (
    await rows(
      'select event_type from outbox_event where aggregate_id = $1 order by occurred_at, id',
      [participantId],
    )
  ).map((row) => row['event_type']);

const toldTo = async (organisationId: string, typeKey: string) => {
  await deliverCompanyNotices({ admin, database: installation.app }, organisationId);
  return (
    await rows(
      'select recipient_user_id from notification where record_id = $1 and type_key = $2',
      [organisationId, typeKey],
    )
  ).map((row) => row['recipient_user_id']);
};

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
      companyName: 'Host Consultants',
      partyType: 'lead_consultant',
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
  host = await signIn(first.token, email);
  client = await company('Crown Estates', 'developer');
  secondClient = await company('Harbour Estates', 'developer');
  builder = await company('Gulf Build', 'main_contractor');
});

afterAll(async () => {
  await closeAuthApps();
  await installation.close();
  await installations.stop();
});

describe('suspending a company and taking it back', () => {
  let tower: Awaited<ReturnType<typeof project>>;
  const reason = 'Insurance lapsed on 1 January';

  beforeAll(async () => {
    tower = await project();
  });

  it('suspends with a reason, audits it, and shows it to the host and to that company', async () => {
    const { participantId, administrator } = tower.contractor;

    const done = await made<Participation>(host, suspension(tower.id, participantId), {
      reason: `  ${reason}  `,
    });

    expect(done).toMatchObject({ status: 'suspended', statusReason: reason });
    expect(await listedAs(host, tower.id, participantId)).toMatchObject({ statusReason: reason });
    expect(await listedAs(administrator, tower.id, participantId)).toMatchObject({
      statusReason: reason,
    });
    expect(await auditOf(participantId)).toEqual(['participant.suspended']);
    expect(await toldTo(builder.id, 'tenancy.company_suspended')).toEqual([administrator.userId]);
  });

  it('then lets that company read and change nothing', async () => {
    const { administrator, participantId } = tower.contractor;
    const members = `${participantsOf(tower.id)}/${participantId}/members`;

    const read = await get(administrator, participantsOf(tower.id));
    const write = await post(administrator, members, {
      userId: administrator.userId,
      roles: [{ roleKey: 'timekeeper_hr' }],
    });

    expect(read.statusCode, read.body).toBe(200);
    expect(write.statusCode, write.body).toBe(403);
  });

  it('takes it back with its own reason, and tells the company and the rest of the system', async () => {
    const { participantId, administrator } = tower.contractor;
    const activations = (await eventsOf(participantId)).filter(
      (type) => type === 'participant.activated.v1',
    ).length;

    const done = await made<Participation>(host, reinstatement(tower.id, participantId), {
      reason: 'Policy renewed',
    });

    expect(done).toMatchObject({ status: 'active', statusReason: 'Policy renewed' });
    expect(await auditOf(participantId)).toEqual([
      'participant.suspended',
      'participant.reinstated',
    ]);
    expect(await toldTo(builder.id, 'tenancy.company_reinstated')).toEqual([administrator.userId]);
    // What a company missed while suspended is given to it by the consumers of its activation.
    const types = await eventsOf(participantId);
    expect(types.filter((type) => type === 'participant.activated.v1')).toHaveLength(
      activations + 1,
    );
  });
});

describe('what suspending refuses', () => {
  let tower: Awaited<ReturnType<typeof project>>;

  beforeAll(async () => {
    tower = await project();
  });

  const reason = { reason: 'Because' };

  it('anybody but the host administrator, changing nothing', async () => {
    const colleague = await invited(host, hostCompany, 'organisation_admin');
    const { participantId } = tower.contractor;

    const answers = [
      await post(colleague, suspension(tower.id, participantId), reason),
      await post(tower.owner.administrator, suspension(tower.id, participantId), reason),
      await post(tower.contractor.administrator, suspension(tower.id, participantId), reason),
      await post(tower.contractor.administrator, reinstatement(tower.id, participantId), reason),
    ];

    // A host colleague without the host's role is not even shown the register.
    expect(answers.map((answer) => answer.statusCode)).toEqual([404, 403, 403, 403]);
    expect(await statusOf(participantId)).toBe('active');
  });

  it('the host company itself', async () => {
    const response = await post(host, suspension(tower.id, tower.hostParticipant), reason);

    expect(response.statusCode, response.body).toBe(409);
    expect(response.json()).toMatchObject({ code: 'HOST_COMPANY_STAYS' });
    expect(await statusOf(tower.hostParticipant)).toBe('active');
  });

  // Not only the appointment that hosts the project: the host company in any other part too.
  it('the host company under a second appointment', async () => {
    await admin.query(
      `update organisations set party_types = party_types || '{pmc}' where id = $1`,
      [hostCompany],
    );
    const second = await made<Participation>(host, participantsOf(tower.id), {
      organisationId: hostCompany,
      partyType: 'pmc',
    });

    const response = await post(host, suspension(tower.id, second.participantId), reason);

    expect(response.statusCode, response.body).toBe(409);
    expect(response.json()).toMatchObject({ code: 'HOST_COMPANY_STAYS' });
    expect(await statusOf(second.participantId)).toBe('active');
  });

  it('the last client company, until another one is on the project', async () => {
    const { participantId } = tower.owner;

    const alone = await post(host, suspension(tower.id, participantId), reason);
    expect(alone.statusCode, alone.body).toBe(409);
    expect(alone.json()).toMatchObject({ code: 'LAST_CLIENT_COMPANY' });
    expect(await statusOf(participantId)).toBe('active');

    const { participantId: secondId } = await appoint(tower.id, secondClient, 'developer');
    await made(host, suspension(tower.id, participantId), reason);
    expect(await statusOf(participantId)).toBe('suspended');

    // A suspended client does not stand in either.
    const other = await listedAs(host, tower.id, secondId);
    const last = await post(host, suspension(tower.id, other?.participantId ?? ''), reason);
    expect(last.statusCode, last.body).toBe(409);
  });

  it('what is not active to suspend, and not suspended to take back', async () => {
    const { participantId } = tower.contractor;

    const early = await post(host, reinstatement(tower.id, participantId), reason);
    await made(host, suspension(tower.id, participantId), reason);
    const twice = await post(host, suspension(tower.id, participantId), reason);

    expect([early.statusCode, twice.statusCode]).toEqual([409, 409]);
    expect(await auditOf(participantId)).toEqual(['participant.suspended']);
  });

  it.each([
    ['none', {}],
    ['blank', { reason: '   ' }],
    ['too long', { reason: 'x'.repeat(501) }],
  ])('a reason that is %s', async (_what, body) => {
    const response = await post(host, suspension(tower.id, tower.contractor.participantId), body);

    expect(response.statusCode, response.body).toBe(400);
  });

  it('an appointment named under another project', async () => {
    const other = await project();

    const response = await post(host, suspension(other.id, tower.contractor.participantId), reason);

    expect(response.statusCode, response.body).toBe(404);
  });

  it('two client companies at the same moment: one of them stays', async () => {
    const race = await project();
    const other = await appoint(race.id, secondClient, 'developer');

    const answers = await Promise.all(
      [race.owner, other].map(({ participantId }) =>
        post(host, suspension(race.id, participantId), reason),
      ),
    );

    expect(answers.map((answer) => answer.statusCode).sort((a, b) => a - b)).toEqual([201, 409]);
  });
});
