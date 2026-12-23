import { randomBytes, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { authTestEnvironment } from '../src/config/auth-test-environment.js';
import { fillInstallationLists } from '../src/installation-setup/installation-lists.js';
import { SYSTEM_CHECKLISTS } from '../src/modules/forms/seed/system-checklists.js';
import { SEED_TRADES } from '../src/modules/roster/index.js';
import { SEED_CATALOGUE } from '../src/modules/staff-documents/index.js';
import { inviteFirstAdministrator } from '../src/modules/tenancy/provisioning/first-administrator.js';
import { createVerifiedSignIn } from '../src/platform/auth/verified-sign-in.js';
import {
  Browser,
  closeAuthApps,
  ISSUER,
  ORIGIN,
  startAuthApp,
} from './support/auth-session-harness.js';
import {
  type EmptyInstallation,
  type EmptyInstallations,
  startEmptyInstallations,
} from './support/empty-installation.js';
import { seatsOn } from './support/seats.js';
import { createFakeLogger } from './support/tenancy-fakes.js';
import { createUserService } from './support/user-linking.js';

/** The second step of setting up an installation: the lists nothing else can be done without. */

const ADDRESS = 'first.admin@example.test';
const PROCESS_TIMEOUT_MS = 60_000;
const DEV_KEY_BYTES = 32;

let installations: EmptyInstallations;
let installation: EmptyInstallation;
let admin: pg.Pool;

beforeAll(async () => {
  installations = await startEmptyInstallations();
});

afterAll(async () => {
  await installations.stop();
});

beforeEach(async () => {
  installation = await installations.create();
  admin = installation.admin;
});

afterEach(async () => {
  await closeAuthApps();
  await installation.close();
});

const firstAdministrator = () =>
  inviteFirstAdministrator(
    {
      owner: installation.owner,
      users: createUserService(installation.app, createFakeLogger().logger),
    },
    {
      companyName: 'Host Developments',
      partyType: 'developer',
      displayName: 'First Admin',
      address: ADDRESS,
    },
  );

const fill = (execute: boolean, logger = createFakeLogger().logger) =>
  fillInstallationLists({ owner: installation.owner, app: installation.app, execute, logger });

const counts = async () =>
  (
    await admin.query<Record<string, number>>(
      `select (select count(*) from trade)::int as trades,
              (select count(*) from document_type)::int as types,
              (select count(*) from staff_role)::int as roles,
              (select count(*) from document_requirement)::int as requirements,
              (select count(*) from form_version)::int as checklists,
              (select count(*) from position_requirement)::int as positions,
              (select count(*) from outbox_event)::int as events,
              (select count(*) from audit_event)::int as audit`,
    )
  ).rows[0];

const filled = {
  trades: SEED_TRADES.length,
  types: 49,
  roles: SEED_CATALOGUE.staffRoles.length,
  requirements: SEED_CATALOGUE.requirements.length,
  checklists: SYSTEM_CHECKLISTS.length,
  positions: 5,
};

describe('filling the lists of an installation', () => {
  it('writes nothing and says what it would write, unless told to execute', async () => {
    await firstAdministrator();
    const before = await counts();
    const { logger, info } = createFakeLogger();

    const report = await fill(false, logger);

    expect(report).toMatchObject({
      executed: false,
      trades: filled.trades,
      staffDocuments: { documentTypes: filled.types, requirements: filled.requirements },
      checklists: { versions: filled.checklists },
    });
    expect(await counts()).toEqual(before);
    expect(info.mock.calls.map((call) => call[1] as string)).toEqual([
      'Dry run: nothing was written. Add --execute to write.',
    ]);
  });

  it('fills every list with the two real logins, and audits the run', async () => {
    const made = await firstAdministrator();

    await fill(true);

    expect(await counts()).toMatchObject(filled);
    const { rows } = await admin.query(
      `select actor_type, record_type, record_id from audit_event
        where action = 'installation.lists_filled'`,
    );
    expect(rows).toEqual([
      { actor_type: 'system', record_type: 'tenant', record_id: made.tenantId },
    ]);
  });

  it('does nothing the second time', async () => {
    await firstAdministrator();
    await fill(true);
    const after = await counts();

    const report = await fill(true);

    expect(report).toMatchObject({
      trades: 0,
      staffDocuments: { documentTypes: 0, staffRoles: 0, requirements: 0 },
      checklists: { definitions: 0, versions: 0 },
    });
    expect(await counts()).toEqual(after);
  });

  it('adds each row once when two runs overlap', async () => {
    await firstAdministrator();

    await Promise.all([fill(true), fill(true)]);

    expect(await counts()).toMatchObject(filled);
  });

  it('leaves a code the company already uses for a row of its own, and warns', async () => {
    const made = await firstAdministrator();
    const code = SEED_CATALOGUE.documentTypes[0]?.code ?? '';
    await admin.query(
      `insert into trade (tenant_id, code, name_en, name_ar) values ($1, 'mason', 'Stone setter', 'x')`,
      [made.tenantId],
    );
    await admin.query(
      `insert into document_type (tenant_id, origin, catalogue_version, code, name_en, name_ar, subject_kind, domain,
         status_category, sensitivity, health, has_number, number_required, has_expiry, expiry_source,
         default_alert_offsets_days, alert_audience, emirate_profile, legal_basis)
       values ($1, 'tenant', 1, $2, 'Ours', 'x', 'person', 'competency', 'competency', 'S2', false, false,
         false, true, 'own', '{30}', '{hr_officer}', 'any', 'practice')`,
      [made.tenantId, code],
    );
    const { logger, warn } = createFakeLogger();

    const report = await fill(true, logger);

    expect(report).toMatchObject({
      trades: filled.trades - 1,
      tradeConflicts: ['mason'],
      staffDocuments: { conflicts: { documentTypes: [code] } },
    });
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ trades: ['mason'], documentTypes: [code] }),
      'Some shipped rows were left out: their code is already in use',
    );
    const { rows } = await admin.query("select name_en from trade where code = 'mason'");
    expect(rows).toEqual([{ name_en: 'Stone setter' }]);
  });

  it('is completed by a second run when the first one stopped between its two writes', async () => {
    await firstAdministrator();
    const failing = {
      withTenant: () => Promise.reject(new Error('The connection was lost.')),
    } as unknown as typeof installation.owner;

    await expect(
      fillInstallationLists({
        owner: failing,
        app: installation.app,
        execute: true,
        logger: createFakeLogger().logger,
      }),
    ).rejects.toThrow('The connection was lost.');
    expect(await counts()).toMatchObject({ checklists: filled.checklists, trades: 0, types: 0 });

    await fill(true);

    expect(await counts()).toMatchObject(filled);
  });

  it('refuses an empty database', async () => {
    await expect(fill(true)).rejects.toMatchObject({ code: 'NO_INSTALLATION' });
  });

  it('refuses an installation without a host company', async () => {
    await admin.query("insert into tenants (name) values ('Bare')");

    await expect(fill(true)).rejects.toMatchObject({ code: 'NO_HOST_COMPANY' });
  });

  it('refuses a database that holds more than one tenant', async () => {
    await admin.query('update installation set multiple_tenants_allowed = true');
    await admin.query("insert into tenants (name) values ('One'), ('Two')");

    await expect(fill(true)).rejects.toMatchObject({ code: 'MANY_TENANTS' });
  });

  it('lets a worker be added to a roster through the route afterwards', async () => {
    const made = await firstAdministrator();
    await createUserService(installation.app, createFakeLogger().logger).acceptInvitation(
      createVerifiedSignIn({ issuer: ISSUER, subject: 'first-admin', verifiedAddress: ADDRESS }),
      made.token,
    );
    await fill(true);
    // Projects and seats have no route yet, so the database gets them directly.
    const projectId = randomUUID();
    const run = (text: string, values: unknown[]) => admin.query(text, values);
    await run(`insert into projects (id, tenant_id, name) values ($1, $2, 'Tower')`, [
      projectId,
      made.tenantId,
    ]);
    const keeper = await seatsOn(run, made.tenantId).seat(projectId);
    await run(
      `update project_member_roles set role_key = 'timekeeper_hr' where project_member_id in
         (select id from project_members where user_id = $1)`,
      [keeper.userId],
    );
    const app = await startAuthApp({}, undefined, installation.app);
    const browser = new Browser(app);
    await browser.signIn(keeper.subject);

    const response = await browser.request(
      'POST',
      `/api/v1/projects/${projectId}/people`,
      { 'x-pm-csrf': '1', origin: ORIGIN, 'idempotency-key': `"${randomUUID()}"` },
      undefined,
      { fullName: 'Site Worker', tradeCode: 'mason', fromDate: '2027-01-10', status: 'planned' },
    );

    expect(response.statusCode, response.body).toBe(201);
  });
});

describe('the install-lists command', () => {
  const run = async (args: readonly string[]) => {
    const environment = {
      DATABASE_URL: installation.urls.app,
      DATABASE_MIGRATION_URL: installation.urls.owner,
      DEPLOYMENT_PROFILE: 'local',
      ...authTestEnvironment,
      SESSION_KEY_PROVIDER: 'local',
      CRYPTO_KEY_PROVIDER: 'development',
      CRYPTO_DEV_ROOT_KEY: randomBytes(DEV_KEY_BYTES).toString('base64'),
      CRYPTO_ESCROW_KEY_FILE: '',
      PUBLIC_ORIGIN: ORIGIN,
    };
    try {
      await promisify(execFile)(
        process.execPath,
        ['--import', 'tsx', 'src/installation-setup/cli/install-lists.ts', ...args],
        { env: { ...process.env, ...environment }, timeout: PROCESS_TIMEOUT_MS },
      );
      return 0;
    } catch (error) {
      return (error as { code?: number }).code;
    }
  };

  it('is a dry run without --execute and writes with it, exiting 0', async () => {
    await firstAdministrator();

    expect(await run([])).toBe(0);
    expect((await counts())?.['trades']).toBe(0);
    expect(await run(['--execute'])).toBe(0);
    expect((await counts())?.['trades']).toBe(filled.trades);
  });

  it('exits 1 on an empty database and 2 on a wrong flag', async () => {
    expect(await run(['--execute'])).toBe(1);
    expect(await run(['--nope'])).toBe(2);
  });
});
