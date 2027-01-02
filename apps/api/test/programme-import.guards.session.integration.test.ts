/** What an import must not lose or let through, through real sessions (design programme.md §7). */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { ProgrammeActivity, ProgrammeImport } from '@pm/contracts';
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

/** What a change sends: an activity without what the calculation adds. */
function inputOf(found: ProgrammeActivity | undefined) {
  if (found === undefined) throw new Error('No activity.');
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
  return input;
}

/** Gives the activity with this code what only the app holds: an Arabic name and a company. */
async function annotate(browser: Browser, code: string): Promise<string> {
  const programme = await read(browser);
  const found = programme.activities.find((activity) => activity.code === code);
  if (found === undefined) throw new Error(`No activity ${code}.`);
  const changed = await send(
    browser,
    `${BASE}/changes`,
    {
      upsertActivities: [
        { ...inputOf(found), nameAr: 'الأساسات', responsibleOrgId: people.main.organisationId },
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

describe('what an import takes away', () => {
  const onlyPiling = { ...source([task('100', 'Piling', 3)]), links: [] };

  it('lists_an_activity_the_file_does_not_hold_before_it_is_removed', async () => {
    const main = await signedIn('main');
    await applied(main, 'xer');
    const before = await read(main);
    const opened = await open(main, 'xer');
    const fileId = await attach(opened.id, fileOf('xer', onlyPiling));

    const asked = (await apply(main, opened.id, fileId)).json<ProgrammeImport>();

    expect(asked.report).toMatchObject({
      refusal: 'PROGRAMME_IMPORT_WOULD_LOSE',
      warnings: [{ code: 'ACTIVITY_REMOVED', ref: 'A101' }],
    });
    expect(await read(main)).toEqual(before);
  });

  it('asks before a link of the file is left out', async () => {
    const main = await signedIn('main');
    await applied(main, 'xml');
    // A link to a task the file does not hold: what another project's link looks like.
    const xml = Buffer.from(fileOf('xml')).toString();
    const bytes = Buffer.from(
      xml.replace(
        '<PredecessorLink>',
        '<PredecessorLink><PredecessorUID>999</PredecessorUID></PredecessorLink><PredecessorLink>',
      ),
    );
    const opened = await open(main, 'xml');
    const fileId = await attach(opened.id, bytes);

    const asked = (await apply(main, opened.id, fileId)).json<ProgrammeImport>();
    const accepted = await apply(main, opened.id, fileId, undefined, true);

    expect(asked.report?.refusal).toBe('PROGRAMME_IMPORT_WOULD_LOSE');
    expect(asked.report?.warnings.map((warning) => warning.code)).toEqual(['LINK_SKIPPED']);
    expect(accepted.json<ProgrammeImport>().status, accepted.body).toBe('applied');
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

const renumbered = async (browser: Browser, codes: Readonly<Record<string, string>>) => {
  const programme = await read(browser);
  const changed = await send(
    browser,
    `${BASE}/changes`,
    {
      upsertActivities: programme.activities.map((found) => ({
        ...inputOf(found),
        code: codes[found.code] ?? found.code,
      })),
    },
    { ifMatch: programme.rowVersion },
  );
  expect(changed.statusCode, changed.body).toBe(200);
};

describe('a Project XML round trip', () => {
  it('keeps_each_Arabic_name_and_company_with_its_own_activity', async () => {
    const main = await signedIn('main');
    await applied(main, 'xer');
    await renumbered(main, { A100: '3', A101: '4' });
    const id = await annotate(main, '3');
    const out = await main.request('GET', `${BASE}/export.xml`);
    expect(out.statusCode, out.body).toBe(200);

    const done = await applied(main, 'xml', out.rawPayload);

    expect(done.status, JSON.stringify(done.report)).toBe('applied');
    const after = await byCode(main);
    expect(after.get('3')).toMatchObject({ id, nameEn: 'Piling', nameAr: 'الأساسات' });
    expect(after.get('4')).toMatchObject({ nameEn: 'Raft', nameAr: null, responsibleOrgId: null });
  });

  it('lists_instead_of_moving_them_when_the_number_now_names_another_task', async () => {
    const main = await signedIn('main');
    await applied(main, 'xml');
    await annotate(main, '3');
    const swapped = source([task('100', 'Raft', 2), task('101', 'Piling', 3)]);
    const opened = await open(main, 'xml');

    const asked = (
      await apply(main, opened.id, await attach(opened.id, fileOf('xml', swapped)))
    ).json<ProgrammeImport>();

    expect(asked.report).toMatchObject({ refusal: 'PROGRAMME_IMPORT_WOULD_LOSE' });
    expect(asked.report?.warnings).toContainEqual({ code: 'ARABIC_NAME_LOST', ref: '3' });
  });
});

describe('a long list of losses', () => {
  it('is_shown_whole_and_before_the_other_warnings', async () => {
    const main = await signedIn('main');
    const programme = await read(main);
    const [first] = programme.activities;
    const MANY = 1000;
    const changed = await send(
      main,
      `${BASE}/changes`,
      {
        upsertActivities: Array.from({ length: MANY }, (_, i) => ({
          ...inputOf(first),
          id: randomUUID(),
          code: `KEEP-THIS-ACTIVITY-${String(i).padStart(6, '0')}`,
          nameAr: 'الأساسات',
          responsibleOrgId: people.main.organisationId,
        })),
      },
      { ifMatch: programme.rowVersion },
    );
    expect(changed.statusCode, changed.body).toBe(200);
    const file = source();
    const opened = await open(main, 'xer');

    const response = await apply(
      main,
      opened.id,
      await attach(
        opened.id,
        fileOf('xer', {
          ...file,
          wbs: [
            { key: '10', parentKey: null, code: 'NOPE', name: 'Elsewhere' },
            { key: '20', parentKey: '10', code: 'SUB', name: 'Substructure' },
          ],
        }),
      ),
    );

    expect(response.statusCode, response.body).toBe(200);
    const warnings = response.json<ProgrammeImport>().report?.warnings ?? [];
    const losses = warnings.filter((warning) => /_(LOST|REMOVED)$/.test(warning.code));
    expect(losses.filter((loss) => loss.ref.startsWith('KEEP-'))).toHaveLength(MANY * 3);
    expect(warnings.slice(0, losses.length)).toEqual(losses);
    expect(warnings.length).toBeGreaterThan(losses.length);
  });
});
