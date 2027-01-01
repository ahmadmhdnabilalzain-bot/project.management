/**
 * The register of requests for information as a file (P-DOC2), by the companies of the story: a
 * file holds what the person's register shows, and an export is nobody's but its requester's.
 */
import { randomUUID } from 'node:crypto';
import type { ExportDownload, ExportJob, RfiDetail } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
import { rowsOf } from '../support/workbook.js';

const worker = exportWorker((text, values) => fixture.postgres.adminPool.query(text, values));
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

    const { rows } = await run(
      `select status, failure_code, object_key from document_export_jobs where id = $1`,
      [id],
    );
    expect(rows).toEqual([
      { status: 'failed', failure_code: 'EXPORT_ACCESS_LOST', object_key: null },
    ]);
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
