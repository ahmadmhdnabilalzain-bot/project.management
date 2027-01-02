/**
 * The register of requests for information as a file (P-DOC2), by the companies of the story: a
 * file holds what the person's register shows, and an export is nobody's but its requester's.
 */
import { randomUUID } from 'node:crypto';
import type { ExportDownload, ExportJob, ModuleSwitches, RfiDetail } from '@pm/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MODULE_SWITCHES } from '../../src/platform/modules/module-switches.token.js';
import { ObjectStorage } from '../../src/platform/storage/index.js';
import {
  call,
  fixture,
  run,
  startStoryWith,
  stopStory,
  userOf,
  type Person,
} from '../document-control/submittal-story.fixture.js';
import { IDS } from '../grants/grants-fixture.js';
import { exportWorker } from '../support/export-worker.js';
import { switchesWithOff } from '../support/module-switches.js';
import { rowsOf } from '../support/workbook.js';

const worker = exportWorker((text, values) => fixture.postgres.adminPool.query(text, values));
/** The installation's switches, which one test turns. */
let switches = switchesWithOff();
const SENT = '=HYPERLINK("http://example.test") clashes on L7';
const DRAFT = 'Draft that only its company reads';

const raise = async (subject: string): Promise<string> => {
  const response = await call('engineer', 'POST', '/rfis', {
    body: {
      subject,
      question: 'Which one governs?',
      lang: 'en',
      disciplineCode: 'ARC',
      addressedOrganisationId: IDS.consultant,
    },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<RfiDetail>().id;
};

const ask = (who: Person, body: object = {}, key?: string) =>
  call(who, 'POST', '/exports', {
    body: { dataset: 'rfis', format: 'xlsx', locale: 'en', ...body },
    ...(key === undefined ? {} : { key }),
  });

async function exported(who: Person, body: object = {}): Promise<ExportJob> {
  const response = await ask(who, body);
  expect(response.statusCode, response.body).toBe(202);
  const { id } = response.json<ExportJob>();
  await worker.run(fixture.database, id);
  return (await call(who, 'GET', `/exports/${id}`)).json<ExportJob>();
}

const subjects = async (job: ExportJob): Promise<string[]> =>
  (await rowsOf(worker.file(job.id))).slice(1).map((row) => row[1] ?? '');

beforeAll(async () => {
  await startStoryWith((builder) => {
    builder.overrideProvider(ObjectStorage).useValue(worker.storage);
    // Every member forwards to the switches of the moment.
    builder.overrideProvider(MODULE_SWITCHES).useValue(
      new Proxy({} as ModuleSwitches, {
        get: (_, name) => Reflect.get(switches, name, switches) as unknown,
      }),
    );
  });
  const sent = await raise(SENT);
  const { rowVersion } = (await call('engineer', 'GET', `/rfis/${sent}`)).json<RfiDetail>();
  const issued = await call('engineer', 'POST', `/rfis/${sent}/issue`, { version: rowVersion });
  expect(issued.statusCode, issued.body).toBe(200);
  await raise(DRAFT);
}, 240_000);
afterAll(stopStory);

describe('the register as a spreadsheet', () => {
  it('holds the rows of the person’s own register, formulas stored as text', async () => {
    const job = await exported('engineer');

    expect(job).toMatchObject({ status: 'succeeded', rowCount: 2, failureCode: null });
    expect((await subjects(job)).sort()).toEqual([`'${SENT}`, DRAFT].sort());
  });

  it('keeps another company’s draft out, as the register does', async () => {
    for (const who of ['resident', 'developer'] as const) {
      expect(await subjects(await exported(who)), who).toEqual([`'${SENT}`]);
    }
  });

  it('is empty for a contractor who has no part in any request', async () => {
    const job = await exported('stranger');

    expect(job).toMatchObject({ status: 'succeeded', rowCount: 0 });
    expect(await subjects(job)).toEqual([]);
  });

  it('takes the filters of the register', async () => {
    const job = await exported('engineer', { filters: { 'filter[state]': 'draft' } });

    expect(await subjects(job)).toEqual([DRAFT]);
  });

  it.each([{ 'filter[state]': 'nonsense' }, { limit: '1' }, { other: 'x' }])(
    'refuses %j, which is no filter of the register',
    async (filters) => {
      const response = await ask('engineer', { filters });

      expect(response.statusCode, response.body).toBe(422);
    },
  );
});

describe('the register as a PDF', () => {
  it('is an Arabic page, right to left, with the project and the person', async () => {
    const job = await exported('resident', { format: 'pdf', locale: 'ar' });

    expect(job.status).toBe('succeeded');
    const page = new TextDecoder().decode(worker.file(job.id));
    expect(page).toContain('<html lang="ar" dir="rtl">');
    expect(page).toContain('طلبات المعلومات');
    expect(page).toContain('clashes on L7');
    expect(page).not.toContain(DRAFT);
  });
});

/** What the audit trail and the row say of a job the worker gave up on. */
const outcomeOf = async (id: string): Promise<unknown[]> => {
  const { rows } = await run(
    `select status, failure_code, object_key from document_export_jobs where id = $1`,
    [id],
  );
  return rows as unknown[];
};

const LOST = [{ status: 'failed', failure_code: 'EXPORT_ACCESS_LOST', object_key: null }];

/** A role that may not see requests for information. */
const WITHOUT_RFIS = 'certifier';

const setRole = (who: Person, role: string) =>
  run(
    `update project_member_roles set role_key = $2
      where project_member_id in (select id from project_members where user_id = $1)`,
    [userOf(who), role],
  );

describe('rights that change after an export is asked for', () => {
  afterAll(async () => {
    await setRole('manager', 'project_manager');
  });

  it('gives no link to a file made before the right was lost', async () => {
    const { id } = await exported('manager');
    expect((await call('manager', 'GET', `/exports/${id}/download`)).statusCode).toBe(200);

    await setRole('manager', WITHOUT_RFIS);

    const response = await call('manager', 'GET', `/exports/${id}/download`);
    expect(response.statusCode, response.body).toBe(403);
    expect((await call('manager', 'GET', `/exports/${id}`)).statusCode).toBe(403);
  });

  it('makes no file for a right lost before the worker came', async () => {
    await setRole('manager', 'project_manager');
    const { id } = (await ask('manager')).json<ExportJob>();
    await setRole('manager', WITHOUT_RFIS);

    await expect(worker.run(fixture.database, id)).rejects.toThrow();

    expect(await outcomeOf(id)).toEqual(LOST);
  });

  it('makes no file for a person who now sits on the project for another company', async () => {
    await setRole('manager', 'project_manager');
    const { id } = (await ask('manager')).json<ExportJob>();
    await run(`insert into memberships (tenant_id, user_id, organisation_id) values ($1, $2, $3)`, [
      IDS.tenantA,
      userOf('manager'),
      IDS.consultant,
    ]);
    await run(
      `update project_members set participant_id = (
         select id from participants where project_id = $2 and organisation_id = $3)
        where user_id = $1`,
      [userOf('manager'), IDS.projectA1, IDS.consultant],
    );
    // A seat that may read the register, so that only the change of company can refuse the job.
    await setRole('manager', 'resident_engineer');

    await expect(worker.run(fixture.database, id)).rejects.toThrow();

    expect(await outcomeOf(id)).toEqual(LOST);
  });
});

describe('a list longer than the file holds', () => {
  it('makes no file rather than a shortened one', async () => {
    const { id } = (await ask('engineer')).json<ExportJob>();

    await expect(worker.run(fixture.database, id, 1)).rejects.toThrow();

    expect(await outcomeOf(id)).toEqual([
      { status: 'failed', failure_code: 'DOCGEN_EXPORT_TOO_LARGE', object_key: null },
    ]);
  });
});

const HOUR_MS = 3_600_000;

describe('how long a link lives', () => {
  it('is sixty seconds at most', async () => {
    const { id } = await exported('engineer');
    const before = Date.now();

    const { expiresAt } = (
      await call('engineer', 'GET', `/exports/${id}/download`)
    ).json<ExportDownload>();

    expect(Date.parse(expiresAt) - before).toBeLessThanOrEqual(61_000);
  });
});

describe('how much may be asked for', () => {
  // Rows of the engineer's, as old as the test wants them, so the limits are reached at once.
  const seed = (n: number, status: string, ageMs: number, who: Person = 'engineer') =>
    run(
      `insert into document_export_jobs (id, tenant_id, project_id, owner_org_id, requested_by,
         dataset, format, locale, filters, status, created_at)
       select gen_random_uuid(), $1, $2, $3, $4, 'rfis', 'xlsx', 'en', '{}', $6,
         now() - ($7::bigint * interval '1 millisecond')
       from generate_series(1, $5)`,
      [IDS.tenantA, IDS.projectA1, IDS.contractor, userOf(who), n, status, ageMs],
    );
  const clear = () => run(`delete from document_export_jobs`, []);

  beforeEach(clear);
  afterAll(clear);

  it('is thirty requests of one person in an hour', async () => {
    await seed(29, 'succeeded', 0);
    expect((await ask('engineer')).statusCode).toBe(202);

    const response = await ask('engineer');

    expect(response.statusCode, response.body).toBe(429);
    expect((await ask('checker')).statusCode).toBe(202);
  });

  it('counts only after whoever of the company is asking has written', async () => {
    await seed(49, 'queued', 0, 'checker');
    const other = await fixture.postgres.adminPool.connect();
    try {
      // Another request of the company, between its count and its commit.
      await other.query('begin');
      await other.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `exports:${IDS.contractor}`,
      ]);
      const pending = Promise.resolve(ask('engineer'));
      await new Promise((resolve) => setTimeout(resolve, 500));
      await other.query(
        `insert into document_export_jobs (id, tenant_id, project_id, owner_org_id, requested_by,
           dataset, format, locale, filters, status, created_at)
         select gen_random_uuid(), tenant_id, project_id, owner_org_id, requested_by, dataset,
           format, locale, filters, status, created_at from document_export_jobs limit 1`,
      );
      await other.query('commit');

      expect((await pending).statusCode).toBe(429);
    } finally {
      other.release();
    }
  });

  it('forgets the requests of more than an hour ago', async () => {
    await seed(30, 'succeeded', HOUR_MS + 60_000);

    expect((await ask('engineer')).statusCode).toBe(202);
  });

  it('is fifty waiting jobs of one company, whoever asked', async () => {
    await seed(50, 'queued', 0, 'checker');

    const response = await ask('engineer');

    expect(response.statusCode, response.body).toBe(429);
    expect((await ask('resident')).statusCode).toBe(202);
  });

  it('does not count a job that will never run', async () => {
    await seed(50, 'queued', HOUR_MS + 60_000, 'checker');

    expect((await ask('engineer')).statusCode).toBe(202);
  });

  it('counts what the company has waiting on its other projects', async () => {
    await seed(50, 'queued', 0, 'checker');
    await run(`update document_export_jobs set project_id = $1`, [IDS.projectA2]);

    expect((await ask('engineer')).statusCode).toBe(429);
  });
});

describe('what is left of exports', () => {
  it('deletes the file of an expired one, and only that', async () => {
    const old = (await exported('engineer')).id;
    const kept = (await exported('engineer')).id;
    await run(
      `update document_export_jobs set expires_at = now() - interval '1 minute' where id = $1`,
      [old],
    );

    await worker.cleanUp(fixture.database, IDS.tenantA);

    expect(() => worker.file(old)).toThrow();
    expect(worker.file(kept).length).toBeGreaterThan(0);
    expect(await outcomeOf(old)).toEqual([
      { status: 'succeeded', failure_code: null, object_key: null },
    ]);
    expect((await call('engineer', 'GET', `/exports/${old}/download`)).statusCode).toBe(404);
  });

  it('marks a job that was never finished as failed, and leaves a young one', async () => {
    const stuck = (await ask('engineer')).json<ExportJob>().id;
    const young = (await ask('engineer')).json<ExportJob>().id;
    await run(
      `update document_export_jobs set created_at = now() - interval '61 minutes' where id = $1`,
      [stuck],
    );

    await worker.cleanUp(fixture.database, IDS.tenantA);

    expect(await outcomeOf(stuck)).toEqual([
      { status: 'failed', failure_code: 'DOCGEN_STALLED', object_key: null },
    ]);
    expect(await outcomeOf(young)).toEqual([
      { status: 'queued', failure_code: null, object_key: null },
    ]);
  });
});

describe('a job that a worker still holds, and a file it left behind', () => {
  const old = (id: string, status: string, leaseMs: number) =>
    run(
      `update document_export_jobs set created_at = now() - interval '61 minutes', status = $2,
         lease_token = gen_random_uuid(), lease_until = now() + ($3::bigint * interval '1 millisecond')
       where id = $1`,
      [id, status, leaseMs],
    );

  it('is left alone while the lease runs, and swept with its file once it has run out', async () => {
    const { id } = (await ask('engineer')).json<ExportJob>();
    // The worker stored the file and never recorded it.
    const key = `t/${IDS.tenantA}/${IDS.projectA1}/stored/export-${id}`;
    await worker.storage.put({ key, contentType: 'x/y', body: new Uint8Array(3) });

    await old(id, 'running', 60_000);
    await worker.cleanUp(fixture.database, IDS.tenantA);
    expect(await outcomeOf(id)).toEqual([
      { status: 'running', failure_code: null, object_key: null },
    ]);
    expect(worker.file(id)).toHaveLength(3);

    await old(id, 'running', -60_000);
    await worker.cleanUp(fixture.database, IDS.tenantA);
    expect(await outcomeOf(id)).toEqual([
      { status: 'failed', failure_code: 'DOCGEN_STALLED', object_key: null },
    ]);
    expect(() => worker.file(id)).toThrow();
  });
});

describe('a suspended company', () => {
  const suspend = (status: 'suspended' | 'active') =>
    run(`update participants set status = $2 where organisation_id = $1`, [IDS.contractor, status]);
  afterAll(() => suspend('active'));

  it('asks for no export and fetches none, and gets no file made', async () => {
    const made = (await exported('engineer')).id;
    const waiting = (await ask('engineer')).json<ExportJob>().id;

    await suspend('suspended');

    expect((await ask('engineer')).statusCode).toBe(403);
    expect((await call('engineer', 'GET', `/exports/${made}/download`)).statusCode).toBe(403);
    await expect(worker.run(fixture.database, waiting)).rejects.toThrow();
    expect(await outcomeOf(waiting)).toEqual(LOST);
  });
});

describe('a role limited to one discipline', () => {
  const limit = (disciplines: string) =>
    run(
      `update project_member_roles set abac_conditions = $2
        where project_member_id in (select id from project_members where user_id = $1)`,
      [userOf('developer'), `{"disciplines": ${disciplines}, "locations": "all"}`],
    );
  afterAll(() => limit('"all"'));

  it('gets the rows of that discipline, as on its screen, and no earlier file', async () => {
    const made = (await exported('developer')).id;

    await limit('["STR"]');

    const screen = (await call('developer', 'GET', '/rfis')).json<{ data: unknown[] }>().data;
    expect(screen).toEqual([]);
    expect(await subjects(await exported('developer'))).toEqual([]);
    expect((await call('developer', 'GET', `/exports/${made}/download`)).statusCode).toBe(403);
  });
});

describe('a list whose module is switched off', () => {
  afterAll(() => {
    switches = switchesWithOff();
  });

  it('does not exist: not to ask for, not to look at, not to fetch', async () => {
    const { id } = await exported('engineer');

    switches = switchesWithOff('document-control', 'quality', 'samples', 'tendering');

    expect((await ask('engineer')).statusCode).toBe(404);
    expect((await call('engineer', 'GET', `/exports/${id}`)).statusCode).toBe(404);
    expect((await call('engineer', 'GET', `/exports/${id}/download`)).statusCode).toBe(404);
  });
});

describe('a file larger than an export may be', () => {
  it('is not kept', async () => {
    const { id } = (await ask('engineer')).json<ExportJob>();

    await expect(worker.run(fixture.database, id, undefined, 100)).rejects.toThrow();

    expect(await outcomeOf(id)).toEqual([
      { status: 'failed', failure_code: 'DOCGEN_EXPORT_TOO_LARGE', object_key: null },
    ]);
    expect(() => worker.file(id)).toThrow();
  });
});

describe('an export', () => {
  it('is its requester’s alone: a colleague and another company are told it is not there', async () => {
    const { id } = await exported('engineer');

    for (const who of ['manager', 'checker', 'resident', 'developer', 'stranger'] as const) {
      for (const url of [`/exports/${id}`, `/exports/${id}/download`]) {
        const response = await call(who, 'GET', url);
        expect(response.statusCode, `${who} ${url} ${response.body}`).toBe(404);
      }
    }
  });

  it('is fetched by a short link, and each fetch is in the audit log', async () => {
    const { id } = await exported('engineer');

    const response = await call('engineer', 'GET', `/exports/${id}/download`);

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<ExportDownload>().url).toContain(`export-${id}`);
    const { rows } = await run(
      `select action from audit_event where record_id = $1 and actor_id = $2 order by seq`,
      [id, userOf('engineer')],
    );
    expect(rows).toEqual([{ action: 'export.requested' }, { action: 'export.downloaded' }]);
  });

  it('has no file before the worker has made it, and none once it has expired', async () => {
    const { id } = (await ask('engineer')).json<ExportJob>();
    expect((await call('engineer', 'GET', `/exports/${id}/download`)).statusCode).toBe(409);

    await worker.run(fixture.database, id);
    await run(`update document_export_jobs set expires_at = now() where id = $1`, [id]);

    expect((await call('engineer', 'GET', `/exports/${id}/download`)).statusCode).toBe(404);
  });

  it('is made once for one idempotency key', async () => {
    const key = randomUUID();

    const first = await ask('engineer', {}, key);
    const again = await ask('engineer', {}, key);

    expect(again.json<ExportJob>().id).toBe(first.json<ExportJob>().id);
    expect(again.headers['idempotent-replayed']).toBe('true');
  });

  it('fails, with no file, when the person has left the project before the worker came', async () => {
    const { id } = (await ask('checker')).json<ExportJob>();
    await run(`update project_members set deleted_at = now() where user_id = $1`, [
      userOf('checker'),
    ]);

    await expect(worker.run(fixture.database, id)).rejects.toThrow();

    expect(await outcomeOf(id)).toEqual(LOST);
  });

  it('is another company’s in no statement: row security gives its row to its own alone', async () => {
    const { id } = await exported('engineer');
    const seen = (org: string) =>
      fixture.asParty(org, (tx) =>
        tx.execute(`select id from document_export_jobs where id = '${id}'`),
      );

    expect((await seen(IDS.contractor)).rows).toHaveLength(1);
    for (const org of [IDS.consultant, IDS.client]) {
      expect((await seen(org)).rows, org).toHaveLength(0);
    }
  });
});
