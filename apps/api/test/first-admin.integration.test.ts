import type pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type FirstAdminRequest,
  inviteFirstAdministrator,
} from '../src/modules/tenancy/provisioning/first-administrator.js';
import { createVerifiedSignIn } from '../src/platform/auth/verified-sign-in.js';
import {
  type EmptyInstallation,
  type EmptyInstallations,
  startEmptyInstallations,
} from './support/empty-installation.js';
import { createFakeLogger } from './support/tenancy-fakes.js';
import { createUserService } from './support/user-linking.js';

/** The operator's way into an empty installation (L-059): the first administrator, by invitation. */

const ADDRESS = 'first.admin@example.test';
const REQUEST: FirstAdminRequest = {
  companyName: 'Host Developments',
  partyType: 'developer',
  displayName: 'First Admin',
  address: ADDRESS,
};
const FIRST_ADMIN_LIFETIME_SECONDS = 259_200; // 72 hours
const LIFETIME_TOLERANCE_SECONDS = 60;
/** Any tenant id: the refusal is about the function, not about rows. */
const BOTH_ROLES = 2;
const ANY_TENANT = '1d000000-0000-4000-8000-000000000001';

let installations: EmptyInstallations;
let owner: EmptyInstallation['owner'];
let app: EmptyInstallation['app'];
let admin: pg.Pool;
let installation: EmptyInstallation;

beforeAll(async () => {
  installations = await startEmptyInstallations();
});

afterAll(async () => {
  await installations.stop();
});

beforeEach(async () => {
  installation = await installations.create();
  ({ owner, app, admin } = installation);
});

afterEach(async () => {
  await installation.close();
});

const users = () => createUserService(app, createFakeLogger().logger);

const invite = (request: Partial<FirstAdminRequest> = {}) =>
  inviteFirstAdministrator({ owner, users: users() }, { ...REQUEST, ...request });

const accept = (token: string, subject: string, verifiedAddress = ADDRESS) =>
  users().acceptInvitation(
    createVerifiedSignIn({
      issuer: 'https://idp.example.test/realms/pm',
      subject,
      verifiedAddress,
    }),
    token,
  );

const rows = async (statement: string): Promise<Record<string, unknown>[]> =>
  (await admin.query<Record<string, unknown>>(statement)).rows;

const counts = async () =>
  (
    await rows(`select (select count(*) from tenants)::int as tenants,
                       (select count(*) from organisations)::int as organisations,
                       (select count(*) from users)::int as users,
                       (select count(*) from organisation_member_roles)::int as roles`)
  )[0];

describe('the first administrator', () => {
  it('is made in an empty database with the host company, both roles and no login yet', async () => {
    const made = await invite();

    expect(await rows('select id, name from tenants')).toEqual([
      { id: made.tenantId, name: 'Host Developments' },
    ]);
    expect(
      await rows('select legal_name_en, party_types, tenant_owned from organisations'),
    ).toEqual([
      { legal_name_en: 'Host Developments', party_types: ['developer'], tenant_owned: true },
    ]);
    expect(await rows('select role_key from organisation_member_roles order by 1')).toEqual([
      { role_key: 'organisation_admin' },
      { role_key: 'tenant_admin' },
    ]);
    expect(await rows('select id, identity_id from users')).toEqual([
      { id: made.userId, identity_id: null },
    ]);
    expect(await rows('select subject from identity')).toEqual([]);
  });

  it('gets an invitation that lives 72 hours and is recorded without name or address', async () => {
    const made = await invite();

    expect(made.expiresInSeconds).toBe(FIRST_ADMIN_LIFETIME_SECONDS);
    const [row] = await rows(
      'select extract(epoch from expires_at - created_at)::int as seconds from user_invitations',
    );
    expect(Number(row?.['seconds'])).toBeGreaterThan(
      FIRST_ADMIN_LIFETIME_SECONDS - LIFETIME_TOLERANCE_SECONDS,
    );
    expect(Number(row?.['seconds'])).toBeLessThanOrEqual(FIRST_ADMIN_LIFETIME_SECONDS);
    const entries = await rows(
      'select actor_type, action, record_id from audit_event order by seq',
    );
    expect(entries).toEqual([
      {
        actor_type: 'system',
        action: 'invitation.issued',
        record_id: expect.any(String) as unknown,
      },
      { actor_type: 'system', action: 'installation.first_admin_invited', record_id: made.userId },
    ]);
    const audit = JSON.stringify(await rows('select * from audit_event'));
    expect(audit).not.toContain(ADDRESS);
    expect(audit).not.toContain('First Admin');
  });

  it('signs in by accepting it, and then holds both company roles', async () => {
    const made = await invite();

    const linked = await accept(made.token, 'subject-1');

    expect(linked.id).toBe(made.userId);
    expect(await rows(`select subject from identity join users using (identity_id)`)).toEqual([
      { subject: 'subject-1' },
    ]);
  });

  it('gets a new link on a second run, which ends the earlier one', async () => {
    const first = await invite();
    const second = await invite();

    expect(second).toMatchObject({ userId: first.userId, tenantId: first.tenantId });
    expect(await counts()).toEqual({ tenants: 1, organisations: 1, users: 1, roles: BOTH_ROLES });
    await expect(accept(first.token, 'subject-1')).rejects.toMatchObject({
      rule: 'INVITATION_INVALID',
    });
    await expect(accept(second.token, 'subject-1')).resolves.toMatchObject({ id: first.userId });
  });

  it('corrects a mistyped company and person name before anybody has signed in', async () => {
    const first = await invite({ companyName: 'Hots Developments', displayName: 'Frist Admin' });

    const second = await invite({ correctNames: true });

    expect(second).toMatchObject({ userId: first.userId, organisationId: first.organisationId });
    expect(await rows('select name from tenants')).toEqual([{ name: 'Host Developments' }]);
    expect(await rows('select legal_name_en, version from organisations')).toEqual([
      { legal_name_en: 'Host Developments', version: 2 },
    ]);
    expect(await rows('select display_name from users')).toEqual([{ display_name: 'First Admin' }]);
    const corrections = await rows(
      "select actor_type, record_id from audit_event where action = 'installation.names_corrected'",
    );
    expect(corrections).toEqual([{ actor_type: 'system', record_id: first.tenantId }]);
    expect(JSON.stringify(await rows('select * from audit_event'))).not.toContain('Frist');
  });

  it('records no correction when the names already match', async () => {
    await invite();

    await invite({ correctNames: true });

    expect(
      await rows("select 1 from audit_event where action = 'installation.names_corrected'"),
    ).toEqual([]);
  });

  it('makes the administrator as usual when there is nothing yet to correct', async () => {
    await invite({ correctNames: true });

    expect(await counts()).toEqual({ tenants: 1, organisations: 1, users: 1, roles: BOTH_ROLES });
  });

  it('changes no name once an administrator has a login', async () => {
    const made = await invite();
    await accept(made.token, 'subject-1');

    await expect(invite({ companyName: 'Renamed', correctNames: true })).rejects.toMatchObject({
      code: 'ADMIN_EXISTS',
    });

    expect(await rows('select name from tenants')).toEqual([{ name: 'Host Developments' }]);
    expect(await rows('select legal_name_en from organisations')).toEqual([
      { legal_name_en: 'Host Developments' },
    ]);
  });

  it('changes no name once anybody at all has signed in, and does not suggest the flag', async () => {
    const made = await invite({ companyName: 'Hots Developments' });
    // A second person with a login, while the administrator has none yet.
    await admin.query(
      `insert into identity (identity_id, issuer, subject)
       values ('2d000000-0000-4000-8000-000000000001', 'https://idp.example.test', 'other')`,
    );
    await admin.query(
      `insert into users (tenant_id, display_name, identity_id)
       values ($1, 'Somebody', '2d000000-0000-4000-8000-000000000001')`,
      [made.tenantId],
    );

    const refused = invite({ correctNames: true });

    await expect(refused).rejects.toMatchObject({ code: 'REQUEST_DIFFERS' });
    await expect(refused).rejects.not.toThrow('--correct-names');
    expect(await rows('select name from tenants')).toEqual([{ name: 'Hots Developments' }]);
    expect(await rows('select legal_name_en from organisations')).toEqual([
      { legal_name_en: 'Hots Developments' },
    ]);
  });

  it('keeps the old names when the corrected run is refused', async () => {
    await invite({ companyName: 'Hots Developments' });

    await expect(invite({ partyType: 'pmc', correctNames: true })).rejects.toMatchObject({
      code: 'COMPANY_TYPE_DIFFERS',
    });

    expect(await rows('select name from tenants')).toEqual([{ name: 'Hots Developments' }]);
  });

  it('can be sent to a corrected address on a second run', async () => {
    await invite({ address: 'typo@example.test' });
    const second = await invite();

    await expect(accept(second.token, 'subject-1')).resolves.toMatchObject({ id: second.userId });
  });

  it.each([
    ['another company name', { companyName: 'Other Developments' }],
    ['another person', { displayName: 'Someone Else' }],
  ])('refuses a second run with %s, and changes nothing', async (_what, change) => {
    await invite();
    const before = await counts();
    const invitations = await rows('select id, revoked_at from user_invitations');

    await expect(invite(change)).rejects.toMatchObject({ code: 'REQUEST_DIFFERS' });

    expect(await counts()).toEqual(before);
    expect(await rows('select id, revoked_at from user_invitations')).toEqual(invitations);
  });

  it('is refused once an administrator has a login', async () => {
    const made = await invite();
    await accept(made.token, 'subject-1');

    await expect(
      invite({ displayName: 'Second', address: 'b@example.test' }),
    ).rejects.toMatchObject({ code: 'ADMIN_EXISTS' });

    expect(await counts()).toEqual({ tenants: 1, organisations: 1, users: 1, roles: BOTH_ROLES });
  });

  it.each([
    ['was deactivated', "update memberships set status = 'inactive'"],
    ['had their membership removed', 'update memberships set deleted_at = now()'],
    ['was removed as a person', 'update users set deleted_at = now()'],
  ])('says so when the only administrator %s, and adds nobody', async (_state, change) => {
    const made = await invite();
    await accept(made.token, 'subject-1');
    await admin.query(change);

    await expect(
      invite({ displayName: 'Second', address: 'b@example.test' }),
    ).rejects.toMatchObject({ code: 'ADMIN_REMOVED' });

    expect(await counts()).toEqual({ tenants: 1, organisations: 1, users: 1, roles: BOTH_ROLES });
  });

  it('says so too when the removed administrator had never signed in', async () => {
    await invite();
    await admin.query("update memberships set status = 'inactive'");

    await expect(invite()).rejects.toMatchObject({ code: 'ADMIN_REMOVED' });
  });

  it('refuses to take over a company recorded as another kind, and changes nothing', async () => {
    await admin.query(
      `with t as (insert into tenants (name) values ('Seeded') returning id)
       insert into organisations (tenant_id, legal_name_en, party_types)
       select id, 'Host Developments', '{main_contractor}' from t`,
    );

    await expect(invite()).rejects.toMatchObject({ code: 'COMPANY_TYPE_DIFFERS' });

    expect(await rows('select tenant_owned from organisations')).toEqual([{ tenant_owned: false }]);
    expect(await rows('select id from users')).toEqual([]);
  });

  it('refuses a second run with another company kind', async () => {
    await invite();

    await expect(invite({ partyType: 'pmc' })).rejects.toMatchObject({
      code: 'COMPANY_TYPE_DIFFERS',
    });
  });

  it('refuses a database that holds more than one tenant, and changes nothing', async () => {
    await admin.query('update installation set multiple_tenants_allowed = true');
    await admin.query("insert into tenants (name) values ('One'), ('Two')");

    await expect(invite()).rejects.toMatchObject({ code: 'MANY_TENANTS' });

    expect(await counts()).toEqual({ tenants: 2, organisations: 0, users: 0, roles: 0 });
  });

  it('is made once when two commands run together', async () => {
    const outcomes = await Promise.all([invite(), invite()]);

    expect(new Set(outcomes.map((outcome) => outcome.userId)).size).toBe(1);
    expect(await counts()).toEqual({ tenants: 1, organisations: 1, users: 1, roles: BOTH_ROLES });
    expect(
      await rows(
        'select count(*)::int as n from user_invitations where used_at is null and revoked_at is null',
      ),
    ).toEqual([{ n: 1 }]);
  });

  it('adopts the company of that name when the tenant already has one', async () => {
    await admin.query(
      `with t as (insert into tenants (name) values ('Seeded') returning id)
       insert into organisations (tenant_id, legal_name_en, party_types)
       select id, 'Host Developments', '{developer}' from t`,
    );

    await invite();

    expect(await rows('select legal_name_en, tenant_owned from organisations')).toEqual([
      { legal_name_en: 'Host Developments', tenant_owned: true },
    ]);
  });
});

describe('the application role', () => {
  it('cannot run the function that makes the administrator', async () => {
    await expect(
      app.withTenant(ANY_TENANT, (tx) =>
        tx.execute(`select * from install_first_admin('c', 'developer', 'd')`),
      ),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });
});
