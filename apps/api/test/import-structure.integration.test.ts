import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  importStructure,
  StructureRefused,
} from '../src/installation-setup/structure/import-structure.js';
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
 * The structure file, imported as the runtime role into an installation set up through its routes,
 * and then used: the contractor records progress on a package the file named.
 */
let installations: EmptyInstallations;
let installation: EmptyInstallation;
let app: StartedAuthApp;
let admin: pg.Pool;
let example: string;
let projectId: string;
let engineer: Browser;
let hostBrowser: Browser;

const rows = async (text: string, values: unknown[] = []): Promise<Record<string, unknown>[]> =>
  (await admin.query<Record<string, unknown>>(text, values)).rows;

const headers = () => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  'idempotency-key': `"${randomUUID()}"`,
});

async function made<T>(who: Browser, path: string, body: object = {}): Promise<T> {
  const response = await who.request('POST', `/api/v1${path}`, headers(), undefined, body);
  expect(response.statusCode, `${path} ${response.body}`).toBe(201);
  return response.json<T>();
}

async function signIn(token: string, email: string) {
  const subject = randomUUID();
  const user = await app.app
    .get(UserService)
    .acceptInvitation(
      createVerifiedSignIn({ issuer: ISSUER, subject, verifiedAddress: email }),
      token,
    );
  const browser = new Browser(app);
  await browser.signIn(subject);
  return { browser, subject, userId: user.id };
}

async function invited(by: Browser, companyId: string, role?: string) {
  const email = `p${randomUUID().slice(0, 8)}@example.test`;
  const issued = await made<{ link: string }>(by, `/companies/${companyId}/invitations`, {
    displayName: email.split('@')[0],
    email,
    ...(role === undefined ? {} : { companyRole: role }),
  });
  return signIn(issued.link.split('#')[1] ?? '', email);
}

beforeAll(async () => {
  example = await readFile(
    new URL('../../../docs/runbooks/examples/structure-example.csv', import.meta.url),
    'utf8',
  );
  installations = await startEmptyInstallations();
  installation = await installations.create();
  admin = installation.admin;
  const email = 'first@example.test';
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
  app = await startAuthApp(
    {
      CRYPTO_KEY_PROVIDER: 'development',
      CRYPTO_DEV_ROOT_KEY: Buffer.alloc(32, 9).toString('base64'),
    },
    undefined,
    installation.app,
  );
  const host = (await signIn(first.token, email)).browser;
  hostBrowser = host;
  projectId = (await made<{ id: string }>(host, '/project-register', { name: 'Tower', code: 'T1' }))
    .id;
  const contractor = (
    await made<{ id: string }>(host, '/companies', {
      legalNameEn: 'Example Contracting',
      partyTypes: ['main_contractor'],
    })
  ).id;
  const { participantId } = await made<{ participantId: string }>(
    host,
    `/project-register/${projectId}/participants`,
    { organisationId: contractor, partyType: 'main_contractor' },
  );
  const boss = await invited(host, contractor, 'organisation_admin');
  await made(host, `/project-register/${projectId}/participants/${participantId}/activation`);
  const person = await invited(boss.browser, contractor);
  await made(boss.browser, `/project-register/${projectId}/participants/${participantId}/members`, {
    userId: person.userId,
    roles: [{ roleKey: 'site_engineer', abacConditions: { disciplines: 'all', locations: 'all' } }],
  });
  engineer = person.browser;
  await engineer.signIn(person.subject);
});

afterAll(async () => {
  await closeAuthApps();
  await installation.close();
  await installations.stop();
});

const run = (file: string, execute = true, projectCode = 't1') =>
  importStructure({
    app: installation.app,
    projectCode,
    file,
    execute,
    logger: createFakeLogger().logger,
  });

const paths = async (table: 'wbs_nodes' | 'location_nodes') =>
  (await rows(`select path from ${table} order by path`)).map((row) => row['path']);
const companies = async () =>
  (
    await rows(
      `select n.path, o.legal_name_en as name from wbs_progress_config c
         join wbs_nodes n on n.id = c.wbs_node_id
         join organisations o on o.id = c.responsible_org_id order by n.path`,
    )
  ).map((row) => `${String(row['path'])} ${String(row['name'])}`);
const audited = async () => (await rows(`select 1 from audit_event`)).length;
const node = async (path: string) =>
  String((await rows('select id from wbs_nodes where path = $1', [path]))[0]?.['id']);

/**
 * A claim as the progress route makes it, not yet committed: the package is locked first, then the
 * entry is written. Runs `other` meanwhile, and commits once it waits for the lock or has ended.
 */
async function duringAClaimOn(path: string, other: () => Promise<unknown>) {
  const nodeId = await node(path);
  const session = await admin.connect();
  try {
    await session.query('begin');
    await session.query('select 1 from wbs_nodes where id = $1 for update', [nodeId]);
    const [writable] = await rows(
      `select string_agg(quote_ident(column_name), ', ') as list from information_schema.columns
        where table_name = 'progress_entry' and is_generated = 'NEVER' and is_identity = 'NO'`,
    );
    const columns = String(writable?.['list']);
    await session.query(
      `insert into progress_entry (${columns})
       select ${columns}
         from (select (jsonb_populate_record(e, jsonb_build_object(
                         'id', gen_random_uuid(), 'wbs_node_id', $1::uuid,
                         'client_entry_id', gen_random_uuid()))).*
                 from progress_entry e limit 1) copy`,
      [nodeId],
    );
    let ended = false;
    const outcome = other().then(
      (value) => {
        ended = true;
        return { value };
      },
      (error: unknown) => {
        ended = true;
        return { error };
      },
    );
    await vi.waitFor(
      async () => {
        const waiting = await rows('select 1 from pg_locks where not granted');
        expect(ended || waiting.length > 0).toBe(true);
      },
      { timeout: 10_000 },
    );
    await session.query('commit');
    return await outcome;
  } finally {
    // After a commit this does nothing; after a failure it frees the lock.
    await session.query('rollback');
    session.release();
  }
}

const faultsOf = async (file: string) => {
  const error: unknown = await run(file).catch((thrown: unknown) => thrown);
  if (!(error instanceof StructureRefused)) throw new Error('The file was not refused.');
  return error.faults.map((fault) => `${String(fault.line)}: ${fault.message}`);
};

const HEADER = 'code,parent_code,name_en,name_ar,node_type,responsible_org';
const added = (...more: string[]) => `${example.trimEnd()}\n${more.join('\n')}\n`;

// The cases build on one another, as runs of one installation do.
describe('import-structure', () => {
  it('writes nothing in a dry run, and says what it would add', async () => {
    const before = await audited();

    const report = await run(example, false);

    expect(report).toMatchObject({ executed: false, added: 8, companiesSet: 2 });
    expect(await paths('wbs_nodes')).toEqual([]);
    expect(await audited()).toBe(before);
  });

  it('adds both trees, names the company on each leaf of its package, and audits it', async () => {
    const report = await run(example);

    expect(report).toMatchObject({
      executed: true,
      added: 8,
      renamed: 0,
      companiesSet: 2,
      leavesWithoutCompany: 1,
      notInFile: 0,
    });
    expect(await paths('location_nodes')).toEqual(['/P1', '/P1/B1', '/P1/B1/L01', '/P1/B1/L02']);
    expect(await paths('wbs_nodes')).toEqual([
      '/T1',
      '/T1/FIN',
      '/T1/STR',
      '/T1/STR/COLS',
      '/T1/STR/RAFT',
    ]);
    expect(await companies()).toEqual([
      '/T1/STR/COLS Example Contracting',
      '/T1/STR/RAFT Example Contracting',
    ]);
    expect(
      await rows(`select 1 from audit_event where action = 'project.structure_imported'`),
    ).toHaveLength(1);
  });

  it('changes nothing the second time', async () => {
    const before = await audited();

    const report = await run(example);

    expect(report).toMatchObject({ added: 0, renamed: 0, companiesSet: 0, notInFile: 0 });
    expect(await audited()).toBe(before);
  });

  it('adds and renames from a changed file and removes nothing', async () => {
    const changed = added('L03,P1/B1,Level 3,,floor,')
      .replace('Raft foundation', 'Raft')
      .replace(/^L02,.*\n/m, '');

    const report = await run(changed);

    expect(report).toMatchObject({ added: 1, renamed: 1, notInFile: 1 });
    expect(await paths('location_nodes')).toContain('/P1/B1/L02');
    expect(
      await rows(`select name_en, name_ar from wbs_nodes where path = '/T1/STR/RAFT'`),
    ).toEqual([{ name_en: 'Raft', name_ar: 'اللبشة' }]);
  });

  it('lists every fault by line and writes nothing', async () => {
    const before = await audited();

    const faults = await faultsOf(
      [
        HEADER,
        'NEW,,New,,package,',
        'X1,NOPE,Orphan,,activity,',
        'F9,,Floor,,floor,',
        'STR,,Structure,,activity,',
        'MEP,,Services,,package,Nobody Ltd',
        'EXT,,External,,package,Host Developments',
        'a_b,,Bad,,package,',
      ].join('\n'),
    );

    expect(faults.map((fault) => fault.split(':')[0])).toEqual(['3', '4', '5', '5', '6', '7', '8']);
    expect(faults.join('\n')).toContain('only a contractor');
    expect(await paths('wbs_nodes')).not.toContain('/T1/NEW');
    expect(await audited()).toBe(before);
  });

  it('refuses a project that does not exist', async () => {
    await expect(run(example, true, 'NONE')).rejects.toMatchObject({ code: 'UNKNOWN_PROJECT' });
  });

  it('lets a package that was measured by itself be split later', async () => {
    await run(added('EXT,,External works,,package,Example Contracting'));
    expect(await companies()).toContain('/T1/EXT Example Contracting');

    await run(
      added('EXT,,External works,,package,Example Contracting', 'PAV,EXT,Paving,,activity,'),
    );

    expect(await companies()).toContain('/T1/EXT/PAV Example Contracting');
    expect(await companies()).not.toContain('/T1/EXT Example Contracting');
  });

  it('gives the contractor a package to record progress on', async () => {
    // Progress is recorded on site only; the stage moves through its own table.
    await admin.query(
      `insert into project_stage_transitions
         (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
          evidence_id)
       select tenant_id, id, stage, 'construction', 'opening', 'Work under way', 'contract',
              gen_random_uuid() from projects where id = $1`,
      [projectId],
    );

    await made(engineer, `/projects/${projectId}/progress/entries`, {
      wbsNodeId: await node('/T1/STR/RAFT'),
      asOfDate: '2026-01-15',
      manualBp: 2500,
    });
  });

  it('keeps the company of work that has progress, and puts nothing under it', async () => {
    const other = randomUUID();
    await admin.query(
      `insert into organisations (id, tenant_id, legal_name_en, party_types)
       select $1, tenant_id, 'Other Contracting', '{enabling_contractor}' from projects where id = $2`,
      [other, projectId],
    );
    await admin.query(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, status)
       select tenant_id, id, $1, 'enabling_contractor', 'active' from projects where id = $2`,
      [other, projectId],
    );

    const moved = await faultsOf(
      example.replace('activity,\nCOLS', 'activity,Other Contracting\nCOLS'),
    );
    const split = await faultsOf(added('PART,STR/RAFT,Part,,activity,'));

    expect(moved).toEqual([expect.stringContaining('its company is not changed')]);
    expect(split).toEqual([expect.stringContaining('nothing is added under it')]);
  });

  it('lets the database refuse what the import would never ask for', async () => {
    const [ids] = await rows(
      `select p.tenant_id as tenant, p.id as project, c.responsible_org_id as contractor,
              c.created_by as actor, o.id as host
         from projects p
         join wbs_progress_config c on c.project_id = p.id and c.responsible_org_id is not null
         join organisations o on o.tenant_id = p.tenant_id and o.tenant_owned
        where p.id = $1 limit 1`,
      [projectId],
    );
    const tenantId = String(ids?.['tenant']);
    const [finishes, raft, structure] = [
      await node('/T1/FIN'),
      await node('/T1/STR/RAFT'),
      await node('/T1/STR'),
    ];
    const other = (
      await rows(`select id from organisations where legal_name_en = $1`, ['Other Contracting'])
    )[0]?.['id'];
    const call = (nodeId: string, companyId: unknown, project = projectId) =>
      installation.app.withScope({ tenantId, projectId: project }, (tx) =>
        tx.execute(
          sql`select installation_set_work_package_company(${nodeId}, ${companyId}, ${ids?.['actor']})`,
        ),
      );
    const refusedBy = (constraint: string) => ({ cause: { constraint } });

    await expect(call(finishes, ids?.['contractor'], randomUUID())).rejects.toMatchObject(
      refusedBy('work_package_unknown'),
    );
    await expect(call(structure, ids?.['contractor'])).rejects.toMatchObject(
      refusedBy('work_package_not_leaf'),
    );
    await expect(call(finishes, ids?.['host'])).rejects.toMatchObject(
      refusedBy('work_package_not_contractor'),
    );
    await expect(call(raft, other)).rejects.toMatchObject(refusedBy('work_package_measured'));
    await expect(call(raft, null)).rejects.toMatchObject(refusedBy('work_package_still_measured'));
    await expect(call(finishes, null)).rejects.toMatchObject(
      refusedBy('work_package_still_measured'),
    );
    await expect(
      installation.app.withScope({ tenantId, projectId }, (tx) =>
        tx.execute(sql`delete from wbs_progress_config`),
      ),
    ).rejects.toMatchObject({
      cause: { message: 'permission denied for table wbs_progress_config' },
    });
  });

  it('serves the set-up command alone, in the name of an administrator of the host', async () => {
    const [ids] = await rows(
      `select p.tenant_id as tenant, c.created_by as actor, c.responsible_org_id as contractor
         from projects p join wbs_progress_config c on c.project_id = p.id
        where p.id = $1 and c.responsible_org_id is not null limit 1`,
      [projectId],
    );
    const tenantId = String(ids?.['tenant']);
    const [someoneElse] = await rows(
      `select user_id from memberships where organisation_id = $1 limit 1`,
      [ids?.['contractor']],
    );
    const finishes = await node('/T1/FIN');
    const call = (actor: unknown, partyOrgId?: string) =>
      installation.app.withScope(
        { tenantId, projectId, ...(partyOrgId === undefined ? {} : { partyOrgId }) },
        (tx) =>
          tx.execute(
            sql`select installation_set_work_package_company(${finishes}, ${ids?.['contractor']}, ${actor})`,
          ),
      );

    await expect(call(ids?.['actor'], String(ids?.['contractor']))).rejects.toMatchObject({
      cause: { constraint: 'work_package_company_scope' },
    });
    for (const actor of [someoneElse?.['user_id'], randomUUID()]) {
      await expect(call(actor)).rejects.toMatchObject({
        cause: { constraint: 'work_package_actor' },
      });
    }
    expect(await companies()).not.toContain('/T1/FIN Example Contracting');
  });

  it('waits for a claim that is being made before it changes the company', async () => {
    const [ids] = await rows(
      `select p.tenant_id as tenant, c.created_by as actor
         from projects p join wbs_progress_config c on c.project_id = p.id where p.id = $1 limit 1`,
      [projectId],
    );
    const [other] = await rows(`select id from organisations where legal_name_en = $1`, [
      'Other Contracting',
    ]);
    const columns = await node('/T1/STR/COLS');

    const outcome = await duringAClaimOn('/T1/STR/COLS', () =>
      installation.app.withScope({ tenantId: String(ids?.['tenant']), projectId }, (tx) =>
        tx.execute(
          sql`select installation_set_work_package_company(${columns}, ${other?.['id']}, ${ids?.['actor']})`,
        ),
      ),
    );

    expect(outcome).toMatchObject({ error: { cause: { constraint: 'work_package_measured' } } });
  });

  it('waits for a claim that is being made before it puts anything under the package', async () => {
    const outcome = await duringAClaimOn('/T1/FIN', () =>
      run(added('PAINT,FIN,Painting,,activity,')),
    );

    const underIt: unknown = expect.stringContaining('nothing is added under it');
    expect(outcome).toMatchObject({ error: { faults: [{ message: underIt }] } });
    expect(await paths('wbs_nodes')).not.toContain('/T1/FIN/PAINT');
  });

  it('waits until the first administrator has signed in', async () => {
    const fresh = await installations.create();
    try {
      await inviteFirstAdministrator(
        { owner: fresh.owner, users: createUserService(fresh.app, createFakeLogger().logger) },
        {
          companyName: 'Host Developments',
          partyType: 'developer',
          displayName: 'First Admin',
          address: 'first@example.test',
        },
      );
      await fresh.admin.query(
        `insert into projects (id, tenant_id, name, code) select gen_random_uuid(), id, 'P', 'P1' from tenants`,
      );

      await expect(
        importStructure({
          app: fresh.app,
          projectCode: 'P1',
          file: example,
          execute: true,
          logger: createFakeLogger().logger,
        }),
      ).rejects.toMatchObject({ code: 'NO_ADMINISTRATOR' });
    } finally {
      await fresh.close();
    }
  });
});

describe('the list of locations', () => {
  interface Listed {
    data: { code: string; level: number; parentId: string | null; id: string }[];
    page: { nextCursor: string | null };
  }
  const get = (who: Browser, path: string) => who.request('GET', `/api/v1${path}`);
  const route = (id: string) => `/projects/${id}/locations`;

  it('gives a person on the project its locations in tree order, a page at a time', async () => {
    const first = (await get(engineer, `${route(projectId)}?limit=3`)).json<Listed>();
    const rest = (
      await get(engineer, `${route(projectId)}?limit=100&cursor=${String(first.page.nextCursor)}`)
    ).json<Listed>();

    const all = [...first.data, ...rest.data];
    expect(all.map((row) => `${row.code}:${String(row.level)}`)).toEqual([
      'P1:1',
      'B1:2',
      'L01:3',
      'L02:3',
      'L03:3',
    ]);
    expect(all[1]?.parentId).toBe(all[0]?.id);
    expect(rest.page.nextCursor).toBeNull();
  });

  it('gives the host the same list at set-up, without a seat', async () => {
    const answer = await get(hostBrowser, `/project-register/${projectId}/locations`);

    expect(answer.statusCode, answer.body).toBe(200);
    expect(answer.json<Listed>().data).toHaveLength(5);
  });

  it('never shows the locations of another project', async () => {
    const other = (
      await made<{ id: string }>(hostBrowser, '/project-register', { name: 'Other', code: 'OT' })
    ).id;
    await run(`${HEADER}\nZZ,,Elsewhere,,plot,`, true, 'OT');

    const mine = (await get(engineer, route(projectId))).json<Listed>().data;
    const theirs = (await get(hostBrowser, `/project-register/${other}/locations`)).json<Listed>();
    const asStranger = await get(engineer, route(other));

    expect(mine.map((row) => row.code)).not.toContain('ZZ');
    expect(theirs.data.map((row) => row.code)).toEqual(['ZZ']);
    expect([403, 404]).toContain(asStranger.statusCode);
  });
});

describe('a file larger than one set of writes', () => {
  it('writes every row and gives every activity its company', async () => {
    const many = Array.from({ length: 1101 }, (_, n) => `ZS${String(n)}`);
    const file = [
      'code,parent_code,name_en,node_type,responsible_org',
      'ZSP,,Sets,package,',
      ...many.map((code) => `${code},ZSP,Work ${code},activity,Example Contracting`),
    ].join('\n');

    const report = await run(file);

    expect(report).toMatchObject({ added: 1102, companiesSet: 1101 });
    const [stored] = await rows(
      `select count(*)::int as n from wbs_progress_config c
         join wbs_nodes w on w.id = c.wbs_node_id where w.code like 'ZS%'`,
    );
    expect(stored?.['n']).toBe(1101);
  }, 60_000);
});
