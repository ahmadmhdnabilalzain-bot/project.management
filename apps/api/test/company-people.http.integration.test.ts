import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, type MockInstance, vi } from 'vitest';
import { createNotificationTypeRegistry } from '../src/modules/platform/notifications/domain/notification-type.js';
import { createRecordDescribers } from '../src/modules/platform/notifications/domain/record-describers.js';
import { notificationPlanner } from '../src/modules/platform/notifications/planner/notification-planner.js';
import { UserService } from '../src/modules/tenancy/services/user.service.js';
import {
  companyAdministratorInvitedNotification,
  companyInvitationRenewedNotification,
  describeCompanies,
} from '../src/modules/tenancy/tenancy.notifications.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { createVerifiedSignIn } from '../src/platform/auth/verified-sign-in.js';
import type { Database } from '../src/platform/database/database.js';
import { runConsumerDelivery } from '../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventMetrics } from '../src/platform/events/observability/ports.js';
import { InMemoryEventKeys } from '../src/platform/events/testing/in-memory-key-port.js';
import { recordingLogger, signedEnvelopeFor } from './events/support.js';
import { switchesWithOff } from './support/module-switches.js';
import {
  Browser,
  closeAuthApps,
  ISSUER,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

/**
 * Companies and their people through the routes, for signed-in browsers: the roles are the ones
 * the session source reads from the database.
 */
let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
let people: ReturnType<typeof seatsOn>;
let logged: string[];
let host: { person: Person; browser: Browser };
let guest: { person: Person; browser: Browser };
let other: { person: Person; browser: Browser };

const TENANT = randomUUID();
const PROJECT = randomUUID();
const BASE = '/api/v1/companies';

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);
const rows = async (text: string, values: unknown[] = []): Promise<Record<string, unknown>[]> =>
  (await fixture.adminPool.query<Record<string, unknown>>(text, values)).rows;

async function companyRole(userId: string, role: string): Promise<void> {
  await run(
    `insert into organisation_member_roles (tenant_id, membership_id, role_key)
     select tenant_id, id, $2 from memberships where user_id = $1`,
    [userId, role],
  );
}

async function signedIn(person: Person): Promise<{ person: Person; browser: Browser }> {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return { person, browser };
}

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(6);
  await run(`insert into tenants (id, name) values ($1, 'Host Developments')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name) values ($1, $2, 'Tower')`, [
    PROJECT,
    TENANT,
  ]);
  people = seatsOn(run, TENANT);

  const hostPerson = await people.seat(PROJECT);
  await run(
    `update organisations set tenant_owned = true, party_types = '{developer}' where id = $1`,
    [hostPerson.organisationId],
  );
  await companyRole(hostPerson.userId, 'tenant_admin');
  await companyRole(hostPerson.userId, 'organisation_admin');
  const guestPerson = await people.seat(PROJECT);
  await companyRole(guestPerson.userId, 'organisation_admin');
  const otherPerson = await people.seat(PROJECT);
  await companyRole(otherPerson.userId, 'organisation_admin');

  logged = [];
  app = await startAuthApp(
    {
      LOG_LEVEL: 'info',
      CRYPTO_KEY_PROVIDER: 'development',
      CRYPTO_DEV_ROOT_KEY: Buffer.alloc(32, 9).toString('base64'),
    },
    { write: (line) => logged.push(line) },
    database,
  );
  host = await signedIn(hostPerson);
  guest = await signedIn(guestPerson);
  other = await signedIn(otherPerson);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

const headers = (key?: string) => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  ...(key === undefined ? {} : { 'idempotency-key': `"${key}"` }),
});
const get = (who: { browser: Browser }, path = '') => who.browser.request('GET', `${BASE}${path}`);
const post = (who: { browser: Browser }, path: string, body: object, key: string = randomUUID()) =>
  who.browser.request('POST', `${BASE}${path}`, headers(key), undefined, body);
const remove = (who: { browser: Browser }, path: string) =>
  who.browser.request('DELETE', `${BASE}${path}`, headers());

const company = (fields: object = {}) => ({
  legalNameEn: `Company ${randomUUID().slice(0, 8)}`,
  partyTypes: ['main_contractor'],
  ...fields,
});
const invitee = (fields: object = {}) => {
  const name = `p${randomUUID().slice(0, 8)}`;
  return { displayName: name, email: `${name}@example.test`, ...fields };
};

async function newCompany(fields: object = {}): Promise<string> {
  const response = await post(host, '', company(fields));
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string }>().id;
}

interface Issued {
  invitationId: string;
  membershipId: string;
  expiresAt: string;
  link?: string;
}

/** An appointment in force; the route that makes one is the project set-up's. */
const appoint = (companyId: string) =>
  run(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status)
     values ($1, $2, $3, 'main_contractor', 'active')`,
    [TENANT, PROJECT, companyId],
  );

async function invite(
  who: { browser: Browser },
  companyId: string,
  fields: object = {},
): Promise<Issued> {
  const response = await post(who, `/${companyId}/invitations`, invitee(fields));
  expect(response.statusCode, response.body).toBe(201);
  return response.json<Issued>();
}

/** Accepts the way the sign-in flow does, and signs the new person in. */
async function accept(issued: Issued, email: string) {
  const token = issued.link?.split('#')[1] ?? '';
  const subject = randomUUID();
  await app.app
    .get(UserService)
    .acceptInvitation(
      createVerifiedSignIn({ issuer: ISSUER, subject, verifiedAddress: email }),
      token,
    );
  const browser = new Browser(app);
  await browser.signIn(subject);
  return { browser, subject };
}

describe('the register of companies', () => {
  it('lets the host administrator put a company on record, and audits it', async () => {
    const response = await post(host, '', company({ legalNameEn: 'Gulf Build', emirate: 'dubai' }));

    expect(response.statusCode, response.body).toBe(201);
    expect(response.json()).toMatchObject({
      legalNameEn: 'Gulf Build',
      isHost: false,
      canSignIn: true,
    });
    const { id } = response.json<{ id: string }>();
    expect(
      await rows(
        `select actor_id from audit_event where action = 'organisation.created' and record_id = $1`,
        [id],
      ),
    ).toEqual([{ actor_id: host.person.userId }]);
  });

  it('adds a company once for a repeated request', async () => {
    const key = randomUUID();
    const body = company();

    const first = await post(host, '', body, key);
    const second = await post(host, '', body, key);

    expect(second.json<{ id: string }>().id).toBe(first.json<{ id: string }>().id);
    expect(
      await rows('select 1 from organisations where legal_name_en = $1', [body.legalNameEn]),
    ).toHaveLength(1);
  });

  it("refuses a company's own administrator, who does not keep the register", async () => {
    const response = await post(guest, '', company());

    expect(response.statusCode).toBe(403);
  });

  it('shows the host administrator every company and others their own only', async () => {
    const all = (await get(host, '?limit=100')).json<{ data: { id: string }[] }>().data;
    const own = (await get(guest)).json<{ data: { id: string }[] }>().data;

    expect(all.map((row) => row.id)).toEqual(
      expect.arrayContaining([guest.person.organisationId, other.person.organisationId]),
    );
    expect(own.map((row) => row.id)).toEqual([guest.person.organisationId]);
  });

  it('pages with a cursor', async () => {
    const first = (await get(host, '?limit=1')).json<{
      data: { id: string }[];
      page: { nextCursor: string };
    }>();
    const second = (await get(host, `?limit=1&cursor=${first.page.nextCursor}`)).json<{
      data: { id: string }[];
    }>();

    expect(second.data[0]?.id).not.toBe(first.data[0]?.id);
  });
});

describe('inviting', () => {
  it('lets the host administrator invite the administrator of a new company', async () => {
    const companyId = await newCompany();
    const body = invitee({ companyRole: 'organisation_admin' });

    const response = await post(host, `/${companyId}/invitations`, body);
    const issued = response.json<Issued>();

    expect(response.statusCode, response.body).toBe(201);
    expect(issued.link).toMatch(new RegExp(`^${ORIGIN}/invitation#`));
    const signedInNow = await accept(issued, body.email);
    // A guest company's roles count only once it is appointed to a project (RULINGS 29).
    const before = await signedInNow.browser.request('GET', BASE);
    expect(before.statusCode, before.body).toBe(403);
    expect(before.json<{ detail: string }>().detail).toContain('appointed to a project');
    await appoint(companyId);
    const own = await signedInNow.browser.request('GET', BASE);
    expect(own.json<{ data: { id: string }[] }>().data.map((row) => row.id)).toEqual([companyId]);
  });

  it('answers a repeat without the link, stores no token and logs none', async () => {
    const companyId = await newCompany();
    const key = randomUUID();
    const body = invitee({ companyRole: 'organisation_admin' });

    const first = (await post(host, `/${companyId}/invitations`, body, key)).json<Issued>();
    const second = (await post(host, `/${companyId}/invitations`, body, key)).json<Issued>();

    expect(second).toEqual({
      invitationId: first.invitationId,
      membershipId: first.membershipId,
      expiresAt: first.expiresAt,
    });
    const token = first.link?.split('#')[1] ?? '';
    const stored = JSON.stringify(await rows('select response_body from idempotency_key'));
    expect(stored).not.toContain(token);
    expect(logged.join('')).toContain(first.invitationId);
    expect(logged.join('')).not.toContain(token);
    expect(logged.join('')).not.toContain(body.email);
    expect(logged.join('')).not.toContain(body.displayName);
  });

  it("lets a company's administrator invite their own people", async () => {
    const issued = await invite(guest, guest.person.organisationId);

    expect(issued.link).toBeDefined();
  });

  it('answers a person of another company as if the company did not exist', async () => {
    const theirs = `/${other.person.organisationId}`;

    for (const response of [
      await post(guest, `${theirs}/invitations`, invitee()),
      await get(guest, `${theirs}/invitations`),
      await get(guest, `${theirs}/members`),
    ]) {
      expect(response.statusCode).toBe(404);
    }
  });

  it('refuses the host administrator an ordinary member of another company', async () => {
    const response = await post(host, `/${guest.person.organisationId}/invitations`, invitee());

    expect(response.statusCode).toBe(403);
  });

  it("lets a company's administrator name a further administrator of their own company", async () => {
    const admin = await guestCompany();

    const issued = await invite(admin, admin.person.organisationId, {
      companyRole: 'organisation_admin',
    });

    expect(issued.link).toBeDefined();
  });

  it.each(['tenant_admin', 'read_only_auditor'])('offers no invitation as %s', async (role) => {
    const response = await post(
      host,
      `/${host.person.organisationId}/invitations`,
      invitee({ companyRole: role }),
    );

    expect(response.statusCode).toBe(400);
  });

  it('refuses a company that is on record only, and adds nobody', async () => {
    const companyId = await newCompany({ partyTypes: ['domestic_subcontractor'] });

    const response = await post(
      host,
      `/${companyId}/invitations`,
      invitee({ companyRole: 'organisation_admin' }),
    );

    expect(response.statusCode, response.body).toBe(422);
    expect(await rows('select 1 from memberships where organisation_id = $1', [companyId])).toEqual(
      [],
    );
  });

  it('answers a company that does not exist with 404', async () => {
    const response = await post(
      host,
      `/${randomUUID()}/invitations`,
      invitee({ companyRole: 'organisation_admin' }),
    );

    expect(response.statusCode).toBe(404);
  });

  it('allows thirty invitations in an hour and no more', async () => {
    const person = await people.seat(PROJECT);
    await companyRole(person.userId, 'organisation_admin');
    const inviter = await signedIn(person);
    for (let count = 0; count < 30; count += 1) {
      await invite(inviter, person.organisationId);
    }

    const response = await post(inviter, `/${person.organisationId}/invitations`, invitee());

    expect(response.statusCode).toBe(429);
    expect(response.headers['retry-after']).toBe('3600');
  });
});

describe('open invitations', () => {
  it('are listed, renewed with a new link that ends the old one, and withdrawn', async () => {
    const companyId = await newCompany();
    const body = invitee({ companyRole: 'organisation_admin' });
    const first = (await post(host, `/${companyId}/invitations`, body)).json<Issued>();

    const listed = (await get(host, `/${companyId}/invitations`)).json<{ data: object[] }>().data;
    expect(listed).toEqual([
      expect.objectContaining({
        invitationId: first.invitationId,
        displayName: body.displayName,
        companyRoles: ['organisation_admin'],
        expired: false,
      }),
    ]);

    const renewed = await post(host, `/${companyId}/invitations/${first.invitationId}/renewal`, {
      email: body.email,
    });
    expect(renewed.statusCode, renewed.body).toBe(201);
    await expect(accept(first, body.email)).rejects.toMatchObject({ rule: 'INVITATION_INVALID' });

    const { invitationId } = renewed.json<Issued>();
    const withdrawn = await remove(host, `/${companyId}/invitations/${invitationId}`);
    expect(withdrawn.statusCode, withdrawn.body).toBe(200);
    expect((await get(host, `/${companyId}/invitations`)).json()).toMatchObject({ data: [] });
    // Somebody who never signed in leaves with the invitation.
    expect((await get(host, `/${companyId}/members`)).json()).toMatchObject({ data: [] });
    await expect(accept(renewed.json<Issued>(), body.email)).rejects.toMatchObject({
      rule: 'INVITATION_INVALID',
    });
  });

  it("let a company's administrator correct the address of a pending administrator", async () => {
    const admin = await guestCompany();
    const companyId = admin.person.organisationId;
    const issued = await invite(admin, companyId, { companyRole: 'organisation_admin' });

    const response = await post(admin, `/${companyId}/invitations/${issued.invitationId}/renewal`, {
      email: 'elsewhere@example.test',
    });

    expect(response.statusCode, response.body).toBe(201);
  });

  it('leave a company that has a signed-in administrator to name its own', async () => {
    const admin = await guestCompany();
    const companyId = admin.person.organisationId;

    const asHost = await post(
      host,
      `/${companyId}/invitations`,
      invitee({ companyRole: 'organisation_admin' }),
    );
    const asCompany = await invite(admin, companyId, { companyRole: 'organisation_admin' });
    const redirected = await post(
      host,
      `/${companyId}/invitations/${asCompany.invitationId}/renewal`,
      { email: 'taken-over@example.test' },
    );

    expect([asHost.statusCode, redirected.statusCode]).toEqual([403, 403]);
  });

  it('let the host correct the address while the company has no administrator yet', async () => {
    const companyId = await newCompany();
    const issued = await invite(host, companyId, { companyRole: 'organisation_admin' });

    const response = await post(host, `/${companyId}/invitations/${issued.invitationId}/renewal`, {
      email: 'right@example.test',
    });

    expect(response.statusCode, response.body).toBe(201);
  });

  it('of another company answer 404', async () => {
    const issued = await invite(other, other.person.organisationId);
    const path = `/${other.person.organisationId}/invitations/${issued.invitationId}`;

    expect((await remove(guest, path)).statusCode).toBe(404);
    expect((await post(guest, `${path}/renewal`, { email: 'a@example.test' })).statusCode).toBe(
      404,
    );
    // Named under the caller's own company it is not there either.
    const underOwn = `/${guest.person.organisationId}/invitations/${issued.invitationId}`;
    expect((await remove(guest, underOwn)).statusCode).toBe(404);
  });
});

describe('removing a member', () => {
  it('ends their access at once and audits it', async () => {
    const body = invitee();
    const issued = (
      await post(guest, `/${guest.person.organisationId}/invitations`, body)
    ).json<Issued>();
    const member = await accept(issued, body.email);
    expect((await member.browser.request('GET', '/api/auth/session')).statusCode).toBe(200);

    const response = await remove(
      guest,
      `/${guest.person.organisationId}/members/${issued.membershipId}`,
    );

    expect(response.statusCode, response.body).toBe(200);
    expect((await member.browser.request('GET', BASE)).statusCode).toBe(401);
    expect(
      await rows(
        `select actor_id from audit_event where action = 'membership.removed' and record_id = $1`,
        [issued.membershipId],
      ),
    ).toEqual([{ actor_id: guest.person.userId }]);
    expect(
      await rows(
        `select 1 from identity_tenant where identity_id in
           (select identity_id from identity where subject = $1)`,
        [member.subject],
      ),
    ).toEqual([]);
  });

  const membershipOf = async (userId: string) =>
    String((await rows('select id from memberships where user_id = $1', [userId]))[0]?.['id']);

  it("takes its turn behind another change to the company's people", async () => {
    const admin = await guestCompany();
    const companyId = admin.person.organisationId;
    const issued = await invite(admin, companyId);
    const holder = await fixture.adminPool.connect();
    try {
      await holder.query('begin');
      await holder.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `pm.company.members:${companyId}`,
      ]);
      let answered = false;
      const removal = remove(admin, `/${companyId}/members/${issued.membershipId}`).then(
        (response) => {
          answered = true;
          return response;
        },
      );

      await vi.waitFor(async () => {
        const waiting = await rows(
          `select 1 from pg_locks where locktype = 'advisory' and not granted`,
        );
        expect(answered || waiting.length > 0).toBe(true);
      });
      expect(answered).toBe(false);
      await holder.query('commit');
      expect((await removal).statusCode).toBe(200);
    } finally {
      holder.release();
    }
  });

  it('refuses to remove yourself', async () => {
    const response = await remove(
      guest,
      `/${guest.person.organisationId}/members/${await membershipOf(guest.person.userId)}`,
    );

    expect(response.statusCode).toBe(403);
  });

  it('keeps the last administrator of a company, whoever asks', async () => {
    const response = await remove(
      host,
      `/${guest.person.organisationId}/members/${await membershipOf(guest.person.userId)}`,
    );

    expect(response.statusCode, response.body).toBe(409);
  });

  it('keeps an administrator of the installation out of reach of a company administrator', async () => {
    const colleague = await people.seat(PROJECT);
    await run(`insert into memberships (tenant_id, user_id, organisation_id) values ($1, $2, $3)`, [
      TENANT,
      colleague.userId,
      host.person.organisationId,
    ]);
    await run('delete from memberships where user_id = $1 and organisation_id = $2', [
      colleague.userId,
      colleague.organisationId,
    ]);
    await companyRole(colleague.userId, 'organisation_admin');
    const hostCompanyAdmin = await signedIn(colleague);

    const response = await remove(
      hostCompanyAdmin,
      `/${host.person.organisationId}/members/${await membershipOf(host.person.userId)}`,
    );

    expect(response.statusCode, response.body).toBe(403);
  });

  it('answers a member of another company with 404', async () => {
    const theirs = await membershipOf(other.person.userId);

    for (const path of [
      `/${other.person.organisationId}/members/${theirs}`,
      `/${guest.person.organisationId}/members/${theirs}`,
    ]) {
      expect((await remove(guest, path)).statusCode).toBe(404);
    }
  });
});

/** A guest company of its own with a signed-in administrator, appointed to the project. */
async function guestCompany(): Promise<{ person: Person; browser: Browser }> {
  const person = await people.seat(PROJECT);
  await companyRole(person.userId, 'organisation_admin');
  return signedIn(person);
}

/** A second person of the company who has signed in. */
async function joined(admin: { person: Person; browser: Browser }, fields: object = {}) {
  const body = invitee(fields);
  const issued = await invite(admin, admin.person.organisationId, body);
  const { browser } = await accept(issued, body.email);
  const [row] = await rows('select user_id from memberships where id = $1', [issued.membershipId]);
  return { membershipId: issued.membershipId, userId: String(row?.['user_id']), browser, body };
}

async function seat(userId: string, organisationId: string): Promise<string> {
  const [row] = await rows(
    `insert into project_members (tenant_id, project_id, user_id, participant_id)
     select tenant_id, project_id, $1, id from participants
      where organisation_id = $2 and project_id = $3 returning id`,
    [userId, organisationId, PROJECT],
  );
  return String(row?.['id']);
}

const openStep = (organisationId: string, userId: string, stepId: string) =>
  run(
    `insert into work_item (tenant_id, project_id, owner_org_id, owner_user_id, instance_class,
                            instance_id, step_id, step_key, record_type, record_id)
     values ($1, $2, $3, $4, 'PRV', $5, $6, 'review', 'submittal', $5)`,
    [TENANT, PROJECT, organisationId, userId, randomUUID(), stepId],
  );

/** The log keeps hashes of the values, so what was recorded is read at the writer. */
let recorded: MockInstance<AuditWriter['record']>;
const endingsOf = (recordId: string) =>
  recorded.mock.calls
    .map(([, entry]) => entry)
    .filter((entry) => entry.recordId === recordId)
    .map(({ action, after }) => ({ action, after }));

describe('what a removal takes with it', () => {
  beforeAll(() => {
    recorded = vi.spyOn(app.app.get(AuditWriter), 'record');
  });

  const memberOf = (admin: { person: Person }, membershipId: string) =>
    `/${admin.person.organisationId}/members/${membershipId}`;

  it('takes the staff role of that company only, and records it', async () => {
    const admin = await guestCompany();
    const elsewhere = await guestCompany();
    const member = await joined(admin);
    const [second] = await rows(
      `insert into memberships (tenant_id, user_id, organisation_id) values ($1, $2, $3) returning id`,
      [TENANT, member.userId, elsewhere.person.organisationId],
    );
    const secondId = String(second?.['id']);
    await run(
      `insert into organisation_member_roles (tenant_id, membership_id, role_key)
       values ($1, $2, 'hr_officer'), ($1, $3, 'hr_officer')`,
      [TENANT, member.membershipId, secondId],
    );

    const response = await remove(admin, memberOf(admin, member.membershipId));

    expect(response.statusCode, response.body).toBe(200);
    expect(endingsOf(member.membershipId)).toEqual([
      expect.objectContaining({ action: 'company_role.removed' }),
      {
        action: 'membership.removed',
        after: {
          userId: member.userId,
          organisationId: admin.person.organisationId,
          companyRoles: ['hr_officer'],
        },
      },
    ]);
    expect(
      await rows('select role_key from organisation_member_roles where membership_id = $1', [
        secondId,
      ]),
    ).toEqual([{ role_key: 'hr_officer' }]);
  });

  it("ends the person's seats through the company", async () => {
    const admin = await guestCompany();
    const member = await joined(admin);
    const projectMemberId = await seat(member.userId, admin.person.organisationId);

    const response = await remove(admin, memberOf(admin, member.membershipId));

    expect(response.statusCode, response.body).toBe(200);
    expect(
      await rows('select deleted_at is null as live from project_members where id = $1', [
        projectMemberId,
      ]),
    ).toEqual([{ live: false }]);
    expect(endingsOf(projectMemberId)).toEqual([
      {
        action: 'project_member.ended',
        after: {
          userId: member.userId,
          organisationId: admin.person.organisationId,
          projectId: PROJECT,
        },
      },
    ]);
  });

  it('is refused while the person alone can act on an open review step', async () => {
    const admin = await guestCompany();
    const member = await joined(admin);
    await seat(member.userId, admin.person.organisationId);
    const stepId = randomUUID();
    await openStep(admin.person.organisationId, member.userId, stepId);
    const path = memberOf(admin, member.membershipId);

    const refusedNow = await remove(admin, path);

    expect(refusedNow.statusCode, refusedNow.body).toBe(409);
    expect(refusedNow.json<{ detail: string }>().detail).toContain('reassigned first');
    expect((await member.browser.request('GET', '/api/auth/session')).statusCode).toBe(200);

    await openStep(admin.person.organisationId, admin.person.userId, stepId);
    const allowed = await remove(admin, path);
    expect(allowed.statusCode, allowed.body).toBe(200);
  });

  it('is still possible while the company is suspended, and inviting is not', async () => {
    const admin = await guestCompany();
    const member = await joined(admin);
    const open = await invite(admin, admin.person.organisationId);
    await run(`update participants set status = 'suspended' where organisation_id = $1`, [
      admin.person.organisationId,
    ]);
    const base = `/${admin.person.organisationId}`;

    const invited = await post(admin, `${base}/invitations`, invitee());
    const withdrawn = await remove(admin, `${base}/invitations/${open.invitationId}`);
    const removed = await remove(admin, memberOf(admin, member.membershipId));

    expect([invited.statusCode, withdrawn.statusCode, removed.statusCode]).toEqual([403, 200, 200]);
    const entry = endingsOf(open.invitationId).find((one) => one.action === 'invitation.withdrawn');
    expect(entry?.after).toMatchObject({
      organisationId: admin.person.organisationId,
      companyRoles: [],
    });
  });
});

describe('who decides the address of a pending person', () => {
  it("keeps a company's administrator from moving seats to another address", async () => {
    const admin = await guestCompany();
    const body = invitee();
    const issued = await invite(admin, admin.person.organisationId, body);
    const [row] = await rows('select user_id from memberships where id = $1', [
      issued.membershipId,
    ]);
    await seat(String(row?.['user_id']), admin.person.organisationId);
    const path = (invitationId: string) =>
      `/${admin.person.organisationId}/invitations/${invitationId}/renewal`;

    const moved = await post(admin, path(issued.invitationId), { email: 'moved@example.test' });
    const same = await post(admin, path(issued.invitationId), { email: body.email });
    const byHost = await post(host, path(same.json<Issued>().invitationId), {
      email: 'moved@example.test',
    });

    expect([moved.statusCode, same.statusCode, byHost.statusCode]).toEqual([403, 201, 403]);
  });
});

/** Delivers the company's notice the way the worker does: the real planner, on the signed event. */
async function deliver(
  organisationId: string,
  notice = companyAdministratorInvitedNotification,
): Promise<void> {
  const [event] = await rows(
    `select id, aggregate_id, payload, actor_id from outbox_event
      where event_type = $2 and payload->>'organisation_id' = $1`,
    [organisationId, notice.eventName],
  );
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const logger = recordingLogger();
  const consumer = notificationPlanner({
    types: createNotificationTypeRegistry([notice]),
    describers: createRecordDescribers(
      ['organisation'],
      [['organisation', describeCompanies(database)]],
    ),
    switches: switchesWithOff(),
    logger,
    metrics: new InMemoryEventMetrics(),
  });
  const envelope = await signedEnvelopeFor(consumer.name, keys, {
    eventId: String(event?.['id']),
    eventType: notice.eventName,
    tenantId: TENANT,
    aggregateType: 'company_invitation',
    aggregateId: String(event?.['aggregate_id']),
    payload: event?.['payload'] as Record<string, unknown>,
    actor: { type: 'user', id: String(event?.['actor_id']) },
  });
  await runConsumerDelivery(
    { database, keys: keys.verifyOnly(), clock: { now: () => new Date() }, logger },
    consumer,
    envelope,
  );
}

describe("the host's administrator is not unseen", () => {
  const told = async (organisationId: string) =>
    rows(
      `select payload, actor_id from outbox_event
        where event_type = 'company.administrator_invited.v1' and payload->>'organisation_id' = $1`,
      [organisationId],
    );

  it("tells a company's other administrators of a renewed invitation, and only them", async () => {
    const admin = await guestCompany();
    const companyId = admin.person.organisationId;
    const body = invitee({ companyRole: 'organisation_admin' });

    const issued = await invite(admin, companyId, body);
    const byHost = await post(host, `/${companyId}/invitations/${issued.invitationId}/renewal`, {
      email: body.email,
    });

    expect(byHost.statusCode, byHost.body).toBe(201);
    await deliver(companyId, companyInvitationRenewedNotification);

    const notified = await rows(
      `select recipient_user_id, project_id from notification where record_id = $1`,
      [companyId],
    );
    expect(notified).toEqual([{ recipient_user_id: admin.person.userId, project_id: null }]);
    const feed = await admin.browser.request('GET', '/api/v1/me/notifications');
    expect(feed.statusCode, feed.body).toBe(200);
    // This person reads Arabic.
    expect(feed.body).toContain(companyInvitationRenewedNotification.messages.ar.title);
    // Nobody who does not administer the company is shown it.
    const shown = await describeCompanies(database)(
      { tenantId: TENANT, userId: guest.person.userId, organisationId: companyId, locale: 'en' },
      [{ type: 'organisation', id: companyId }],
    );
    expect(shown.size).toBe(0);
  });

  it('tells a colleague of a renewal an administrator of the company asked for', async () => {
    const admin = await guestCompany();
    const companyId = admin.person.organisationId;
    const colleague = await joined(admin, { companyRole: 'organisation_admin' });
    const body = invitee();
    const issued = await invite(admin, companyId, body);

    await post(admin, `/${companyId}/invitations/${issued.invitationId}/renewal`, {
      email: body.email,
    });
    await deliver(companyId, companyInvitationRenewedNotification);

    expect(
      await rows(`select recipient_user_id from notification where record_id = $1`, [companyId]),
    ).toEqual([{ recipient_user_id: colleague.userId }]);
  });

  it("tells the host company's other administrator of a further one", async () => {
    const colleague = await joined(host, { companyRole: 'organisation_admin' });
    const companyId = host.person.organisationId;
    const before = (await told(companyId)).length;

    await invite(host, companyId, { companyRole: 'organisation_admin' });

    const events = await told(companyId);
    expect(events).toHaveLength(before + 1);
    expect(colleague.userId).not.toBe(host.person.userId);
  });

  it('says nothing about the first administrator of a company', async () => {
    const companyId = await newCompany();

    await invite(host, companyId, { companyRole: 'organisation_admin' });

    expect(await told(companyId)).toEqual([]);
  });
});
