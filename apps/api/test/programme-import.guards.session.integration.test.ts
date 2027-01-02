/** What an import must not lose or let through, through real sessions (design programme.md §7). */
import { sql } from 'drizzle-orm';
import type { ProgrammeImport } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from './support/auth-session-harness.js';
import {
  BASE,
  fixture,
  NODE,
  people,
  PROJECT,
  read,
  run,
  send,
  signedIn,
  startProgrammeApp,
  stopProgrammeApp,
  TENANT,
} from './support/programme-app.js';
import {
  apply,
  applied,
  attach,
  exported,
  fileOf,
  IMPORTS,
  open,
  serveStoredFiles,
  source,
  task,
} from './support/programme-import.js';

beforeAll(startProgrammeApp);
beforeAll(serveStoredFiles);
beforeAll(async () => {
  const main = await signedIn('main');
  const started = await send(main, BASE, { projectStart: '2027-01-04' });
  expect(started.statusCode, started.body).toBe(201);
});
afterAll(stopProgrammeApp);

const codeOf = (response: { json: () => unknown }) => (response.json() as { code: string }).code;

const suspended = async (work: () => Promise<void>): Promise<void> => {
  const status = (value: string) =>
    run(`update participants set status = $2 where id = $1`, [people.main.participantId, value]);
  await status('suspended');
  try {
    await work();
  } finally {
    await status('active');
  }
};

/** Gives the activity with this code what only the app holds: an Arabic name and a company. */
async function annotate(browser: Browser, code: string): Promise<string> {
  const programme = await read(browser);
  const found = programme.activities.find((activity) => activity.code === code);
  if (found === undefined) throw new Error(`No activity ${code}.`);
  const {
    status: _status,
    earlyStart: _earlyStart,
    earlyFinish: _earlyFinish,
    lateStart: _lateStart,
    lateFinish: _lateFinish,
    totalFloatDays: _total,
    freeFloatDays: _free,
    critical: _critical,
    ...input
  } = found;
  const changed = await send(
    browser,
    `${BASE}/changes`,
    {
      upsertActivities: [
        { ...input, nameAr: 'الأساسات', responsibleOrgId: people.main.organisationId },
      ],
    },
    { ifMatch: programme.rowVersion },
  );
  expect(changed.statusCode, changed.body).toBe(200);
  return found.id;
}

const byCode = async (browser: Browser) =>
  new Map((await read(browser)).activities.map((activity) => [activity.code, activity]));

describe('importing again', () => {
  it('keeps the activity, its Arabic name and its company where the code matches', async () => {
    const main = await signedIn('main');
    await applied(main, 'xer');
    const id = await annotate(main, 'A100');

    const done = await applied(
      main,
      'xer',
      fileOf('xer', source([task('100', 'Bored piling', 4), task('101', 'Raft', 2)])),
    );

    expect(done.status).toBe('applied');
    expect((await byCode(main)).get('A100')).toMatchObject({
      id,
      nameEn: 'Bored piling',
      nameAr: 'الأساسات',
      responsibleOrgId: people.main.organisationId,
    });
  });

  it('lists what has no match and changes nothing until that is accepted', async () => {
    const main = await signedIn('main');
    await applied(main, 'xer');
    await annotate(main, 'A100');
    const before = await read(main);
    const opened = await open(main, 'xer');
    const fileId = await attach(
      opened.id,
      fileOf('xer', { ...source([task('101', 'Raft', 2), task('102', 'Walls', 3)]), links: [] }),
    );

    const asked = (await apply(main, opened.id, fileId)).json<ProgrammeImport>();

    expect(asked.status).toBe('invalid');
    expect(asked.report).toMatchObject({ refusal: 'PROGRAMME_IMPORT_WOULD_LOSE' });
    expect(asked.report?.warnings).toEqual(
      expect.arrayContaining([
        { code: 'ARABIC_NAME_LOST', ref: 'A100' },
        { code: 'RESPONSIBLE_COMPANY_LOST', ref: 'A100' },
      ]),
    );
    expect(await read(main)).toEqual(before);

    const accepted = await send(
      main,
      `${IMPORTS}/${opened.id}/apply`,
      { attachmentId: fileId, defaultWbsNodeId: NODE, discardUnmatched: true },
      { ifMatch: before.rowVersion },
    );
    expect(accepted.json<ProgrammeImport>().status, accepted.body).toBe('applied');
    expect([...(await byCode(main)).keys()].sort()).toEqual(['A101', 'A102']);
  });

  it('writes back only the latest import, so that an older file is not rewritten', async () => {
    const main = await signedIn('main');
    const older = await applied(main, 'xer');
    const latest = await applied(main, 'xml');

    expect(codeOf(await exported(main, older.id))).toBe('PROGRAMME_FILE_UNUSABLE');
    expect((await exported(main, latest.id)).statusCode).toBe(200);
  });

  it('records the hash of the file that was applied', async () => {
    const done = await applied(await signedIn('main'), 'xer');

    const { rows } = await run(`select file_hash from programme_import where id = $1`, [done.id]);

    expect(rows[0]).toEqual({ file_hash: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown });
  });

  it('names a field with a NUL byte instead of failing', async () => {
    const main = await signedIn('main');
    const marked = Buffer.from(
      fileOf('xer', source([task('100', 'Pil#ng', 3), task('101', 'R', 2)])),
    );
    marked[marked.indexOf('#')] = 0;

    const done = await applied(main, 'xer', marked);

    expect(done.status).toBe('invalid');
    expect(done.report?.faults).toEqual([{ table: 'activity', ref: '1', field: 'nameEn' }]);
  });

  it('says what a Project XML export cannot hold', async () => {
    const main = await signedIn('main');
    await applied(main, 'xer');

    const answer = await main.request('GET', `${BASE}/export.xml`);

    expect(answer.statusCode, answer.body).toBe(200);
    expect(answer.headers['x-pm-not-kept']).toBe('CODE_NOT_KEPT=2');
  });
});

describe('a file that repeats a code', () => {
  it('is refused, and no row of it takes the place of another', async () => {
    const main = await signedIn('main');
    await applied(main, 'xer');
    const before = await read(main);
    const twice = { ...source([task('100', 'One', 3), task('101', 'Two', 2)]), links: [] };
    const repeated = {
      ...twice,
      activities: twice.activities.map((activity) => ({ ...activity, code: 'A100' })),
    };

    const done = await applied(main, 'xer', fileOf('xer', repeated));

    expect(done.status).toBe('invalid');
    expect(await read(main)).toEqual(before);
  });
});

describe('the guards of an import', () => {
  it('opens none for a suspended company', async () => {
    const main = await signedIn('main');
    await suspended(async () => {
      expect((await send(main, IMPORTS, { format: 'xer' })).statusCode).toBe(403);
    });
  });

  it('tells a former owner nothing of the programme that is no longer theirs', async () => {
    const main = await signedIn('main');
    await applied(main, 'xer');
    await annotate(main, 'A100');
    const opened = await open(main, 'xer');
    const fileId = await attach(
      opened.id,
      fileOf('xer', { ...source([task('200', 'Other', 1)]), links: [] }),
    );
    const version = (await read(main)).rowVersion;
    const owner = (orgId: string) => run(`update programme set owner_org_id = $1`, [orgId]);
    await owner(people.secondMain.organisationId);
    try {
      const answer = await apply(main, opened.id, fileId, version);

      expect(answer.statusCode, answer.body).toBe(404);
      expect(answer.body).not.toContain('A100');
    } finally {
      await owner(people.main.organisationId);
    }
  });

  it('says a stale version before it compares anything', async () => {
    const main = await signedIn('main');
    const opened = await open(main, 'xer');
    const fileId = await attach(opened.id, fileOf('xer'));

    expect(codeOf(await apply(main, opened.id, fileId, 1))).toBe('STALE_VERSION');
  });

  it('takes no file that is attached to another kind of record', async () => {
    const main = await signedIn('main');
    const opened = await open(main, 'xer');
    const fileId = await attach(opened.id, fileOf('xer'));
    await run(`update attachments set record_type = 'rfi' where id = $1`, [fileId]);

    expect(codeOf(await apply(main, opened.id, fileId))).toBe('PROGRAMME_FILE_UNUSABLE');
  });

  it('waits for whoever holds the import, and sees what they did', async () => {
    const main = await signedIn('main');
    const opened = await open(main, 'xer');
    const fileId = await attach(opened.id, fileOf('xer'));
    const version = (await read(main)).rowVersion;
    const database = fixture.createAppDatabase(1);
    let pending: ReturnType<typeof apply> | undefined;

    await database.withScope(
      { tenantId: TENANT, projectId: PROJECT, partyOrgId: people.main.organisationId },
      async (tx) => {
        await tx.execute(
          sql`update programme_import set status = 'applied' where id = ${opened.id}`,
        );
        pending = apply(main, opened.id, fileId, version);
        await new Promise((resolve) => setTimeout(resolve, 1000));
      },
    );

    const answer = await (pending ?? Promise.reject(new Error('never sent')));
    expect(codeOf(answer), answer.body).toBe('PROGRAMME_FILE_UNUSABLE');
  });
});
