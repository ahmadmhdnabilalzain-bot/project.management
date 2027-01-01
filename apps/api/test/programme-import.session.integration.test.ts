/** Import and write-back of a programme file through real sessions (design programme.md §7). */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type {
  Programme,
  ProgrammeActivity,
  ProgrammeImport,
  ProgrammeImportList,
  ProgrammeNodes,
} from '@pm/contracts';
import {
  type FileActivity,
  type FileProgramme,
  readMspXml,
  readXer,
  writeMspXml,
  writeXer,
} from '@pm/schedule-files';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Browser } from './support/auth-session-harness.js';
import {
  BASE,
  fixture,
  FOREIGN_NODE,
  NODE,
  people,
  PROJECT,
  read,
  run,
  send,
  signedIn,
  startProgrammeApp,
  stopProgrammeApp,
  storage,
  TENANT,
} from './support/programme-app.js';

const IMPORTS = `${BASE}/imports`;
const stored = new Map<string, Uint8Array>();

beforeAll(startProgrammeApp);
beforeAll(() => {
  // Stands in for the object store; the upload and its scan are the attachment module's own.
  vi.spyOn(storage(), 'readBytes').mockImplementation((key) => {
    const found = stored.get(key);
    return found === undefined ? Promise.reject(new Error('no object')) : Promise.resolve(found);
  });
});
afterAll(stopProgrammeApp);

const calendar = {
  key: '1',
  name: 'Site week',
  weekdaysOff: [6, 7],
  holidays: [],
  extraWorkingDays: [],
  hoursPerDay: 8,
};

const task = (key: string, name: string, durationDays: number): FileActivity => ({
  key,
  wbsKey: '20',
  code: `A${key}`,
  name,
  kind: 'task',
  durationDays,
  calendarKey: '1',
  actualStart: null,
  actualFinish: null,
  remainingDays: null,
  startNoEarlierThan: null,
  startNoLaterThan: null,
  finishNoEarlierThan: null,
  finishNoLaterThan: null,
});

/** A file whose breakdown names the project's root node and a node the project does not have. */
const source = (
  activities = [task('100', 'Piling', 3), task('101', 'Raft', 2)],
): FileProgramme => ({
  projectStart: '2027-01-04',
  dataDate: null,
  mustFinishBy: null,
  calendars: [calendar],
  wbs: [
    { key: '10', parentKey: null, code: 'ROOT', name: 'Tower' },
    { key: '20', parentKey: '10', code: 'SUB', name: 'Substructure' },
  ],
  activities,
  links: [{ predecessorKey: '100', successorKey: '101', type: 'FS', lagDays: 0 }],
  warnings: [],
});

const fileOf = (format: 'xer' | 'xml', programme: FileProgramme = source()): Uint8Array =>
  format === 'xer' ? writeXer({ programme }) : writeMspXml({ programme }).bytes;

async function open(browser: Browser, format: 'xer' | 'xml'): Promise<ProgrammeImport> {
  const response = await send(browser, IMPORTS, { format });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<ProgrammeImport>();
}

/** The row a finished upload and scan leave behind. */
async function attach(importId: string, bytes: Uint8Array, status = 'clean'): Promise<string> {
  const id = randomUUID();
  const storageKey = `t/${TENANT}/${PROJECT}/stored/${id}`;
  stored.set(storageKey, bytes);
  await run(
    `insert into attachments
       (id, tenant_id, project_id, record_type, record_id, uploaded_by, original_filename,
        declared_content_type, size_bytes, status, storage_key)
     values ($1, $2, $3, 'programme_import', $4, $5, 'programme', 'text/plain', $6, $7, $8)`,
    [id, TENANT, PROJECT, importId, people.main.userId, bytes.length, status, storageKey],
  );
  return id;
}

async function apply(browser: Browser, importId: string, attachmentId: string, ifMatch?: number) {
  const version = ifMatch ?? (await read(browser)).rowVersion;
  return send(
    browser,
    `${IMPORTS}/${importId}/apply`,
    { attachmentId, defaultWbsNodeId: NODE },
    { ifMatch: version },
  );
}

async function applied(browser: Browser, format: 'xer' | 'xml', bytes = fileOf(format)) {
  const opened = await open(browser, format);
  const response = await apply(browser, opened.id, await attach(opened.id, bytes));
  expect(response.statusCode, response.body).toBe(200);
  return response.json<ProgrammeImport>();
}

const exported = (browser: Browser, importId: string) =>
  browser.request('GET', `${IMPORTS}/${importId}/export`);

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

const codeOf = (response: { json: () => unknown }) => (response.json() as { code: string }).code;

/** Project has no field for an activity code: its files carry the row number instead. */
const CODES = { xer: ['A100', 'A101'], xml: ['3', '4'] } as const;

const shape = (programme: Programme) =>
  programme.activities.map((a) => [a.code, a.nameEn, a.durationDays, a.earlyStart, a.earlyFinish]);

describe('a programme file through a real session', () => {
  it('opens an import once the programme is there', async () => {
    const main = await signedIn('main');
    const started = await send(main, BASE, { projectStart: '2027-01-04' });
    expect(started.statusCode, started.body).toBe(201);
  });

  it.each(['xer', 'xml'] as const)(
    'replaces the programme with the %s file and gives the same file back',
    async (format) => {
      const main = await signedIn('main');
      const bytes = fileOf(format);
      const done = await applied(main, format, bytes);
      expect(done.status).toBe('applied');
      expect(done.report).toMatchObject({ activities: 2, links: 1, refusal: null, faults: [] });
      // The node `SUB` is not on the project: its activities go under `ROOT`, its parent.
      const programme = await read(main);
      expect(shape(programme)).toEqual([
        [CODES[format][0], 'Piling', 3, '2027-01-04', '2027-01-06'],
        [CODES[format][1], 'Raft', 2, '2027-01-07', '2027-01-08'],
      ]);
      expect(programme.activities.map((a) => a.wbsNodeId)).toEqual([NODE, NODE]);
      expect(programme.calendars).toHaveLength(1);

      const listed = await main.request('GET', IMPORTS);
      expect(listed.json<ProgrammeImportList>().imports[0]?.id).toBe(done.id);
      const nodes = await main.request('GET', `${BASE}/nodes`);
      expect(nodes.json<ProgrammeNodes>().nodes.map((n) => n.id)).toEqual([NODE]);

      const back = await exported(main, done.id);
      expect(back.statusCode, back.body).toBe(200);
      expect(back.headers['content-disposition']).toBe(
        `attachment; filename="programme.${format}"`,
      );
      expect(back.rawPayload.equals(Buffer.from(bytes))).toBe(true);
    },
  );

  it.each(['xer', 'xml'] as const)('writes a later change into the %s file', async (format) => {
    const main = await signedIn('main');
    const done = await applied(main, format);
    const before = await read(main);
    const [first] = before.activities;
    const changed = await send(
      main,
      `${BASE}/changes`,
      {
        upsertActivities: [
          { ...inputOf(first), durationDays: 5 },
          // Written in the app since: the file has no id for it yet.
          { ...inputOf(first), id: randomUUID(), code: 'NEW', nameEn: 'Curing' },
        ],
      },
      { ifMatch: before.rowVersion },
    );
    expect(changed.statusCode, changed.body).toBe(200);
    const back = await exported(main, done.id);
    expect(back.statusCode, back.body).toBe(200);
    const file = (format === 'xer' ? readXer : readMspXml)(back.rawPayload);
    expect(file.activities.map((a) => [a.name, a.durationDays])).toEqual(
      expect.arrayContaining([
        ['Piling', 5],
        ['Raft', 2],
        ['Curing', 3],
      ]),
    );
    expect(file.activities).toHaveLength(3);
    expect(file.wbs.map((node) => node.code)).toContain('SUB');
  });

  it.each([
    [
      'a file that is none',
      new TextEncoder().encode('not a programme'),
      { refusal: expect.stringMatching(/^FILE_/) as unknown },
    ],
    [
      'a price in a name',
      fileOf('xer', source([task('100', 'Piling AED 90,000', 3), task('101', 'Raft', 2)])),
      { refusal: null, faults: [{ table: 'activity', ref: '1', field: 'nameEn' }] },
    ],
  ])('leaves the programme as it was for %s, and repeats none of it', async (_, bytes, report) => {
    const main = await signedIn('main');
    const before = await read(main);
    const done = await applied(main, 'xer', bytes);
    expect(done.status).toBe('invalid');
    expect(done.report).toMatchObject(report);
    expect(JSON.stringify(done.report)).not.toMatch(/90,000|AED|not a programme/);
    expect(await read(main)).toEqual(before);
    expect(codeOf(await exported(main, done.id))).toBe('PROGRAMME_FILE_UNUSABLE');
  });

  it('refuses a file that did not pass the scan, and a stale version', async () => {
    const main = await signedIn('main');
    const opened = await open(main, 'xer');
    const pending = await attach(opened.id, fileOf('xer'), 'quarantined');
    expect(codeOf(await apply(main, opened.id, pending))).toBe('PROGRAMME_FILE_UNUSABLE');
    const clean = await attach(opened.id, fileOf('xer'));
    expect(codeOf(await apply(main, opened.id, clean, 1))).toBe('STALE_VERSION');
    const foreign = await send(
      main,
      `${IMPORTS}/${opened.id}/apply`,
      { attachmentId: clean, defaultWbsNodeId: FOREIGN_NODE },
      { ifMatch: (await read(main)).rowVersion },
    );
    expect(codeOf(foreign)).toBe('REFERENCE_INVALID');
    expect((await apply(main, opened.id, clean)).statusCode).toBe(200);
    expect(codeOf(await apply(main, opened.id, clean))).toBe('PROGRAMME_FILE_UNUSABLE');
  });

  // The attachment routes are the way a file gets in: completing an upload first asks whether the
  // caller may see the file, so a file its own uploader cannot see never finishes.
  it('shows the uploader its own file on the attachment routes, and nobody else', async () => {
    const main = await signedIn('main');
    const opened = await open(main, 'xer');
    const fileId = await attach(opened.id, fileOf('xer'), 'pending_upload');
    const one = (browser: Browser) =>
      browser.request('GET', `/api/v1/projects/${PROJECT}/attachments/${fileId}`);
    const own = await one(main);
    expect(own.statusCode, own.body).toBe(200);
    const listed = await main.request(
      'GET',
      `/api/v1/projects/${PROJECT}/attachments?recordType=programme_import&recordId=${opened.id}`,
    );
    expect(listed.json<{ items: { id: string }[] }>().items.map((f) => f.id)).toEqual([fileId]);
    for (const party of ['secondMain', 'consultant', 'developer', 'otherContractor'] as const) {
      expect((await one(await signedIn(party))).statusCode, party).toBe(404);
    }
  });

  it('keeps an import, and its file, from a second main contractor', async () => {
    const main = await signedIn('main');
    const done = await applied(main, 'xer');
    const second = await signedIn('secondMain');
    const answers = [
      await send(second, IMPORTS, { format: 'xer' }),
      await second.request('GET', IMPORTS),
      await second.request('GET', `${IMPORTS}/${done.id}`),
      await send(
        second,
        `${IMPORTS}/${done.id}/apply`,
        { attachmentId: randomUUID(), defaultWbsNodeId: NODE },
        { ifMatch: 1 },
      ),
      await exported(second, done.id),
    ];
    expect(answers.map((a) => a.statusCode)).toEqual([404, 404, 404, 404, 404]);
    const slot = (browser: Browser) =>
      send(browser, `/api/v1/projects/${PROJECT}/attachments`, {
        recordType: 'programme_import',
        recordId: done.id,
        filename: 'programme.xer',
        contentType: 'text/plain',
        sizeBytes: 10,
      });
    const asked = await slot(second);
    // The attachment routes' answers for a record the caller may not see.
    expect(codeOf(asked)).toBe('REFERENCE_INVALID');
    const files = (browser: Browser) =>
      browser.request(
        'GET',
        `/api/v1/projects/${PROJECT}/attachments?recordType=programme_import&recordId=${done.id}`,
      );
    expect(codeOf(await files(second))).toBe('NOT_FOUND');
    expect((await files(main)).statusCode).toBe(200);
  });

  it('is invisible to another company in the database itself', async () => {
    const database = fixture.createAppDatabase(1);
    const rows = (partyOrgId: string) =>
      database.withScope({ tenantId: TENANT, projectId: PROJECT, partyOrgId }, async (tx) => {
        const found = await tx.execute(sql`select id from programme_import`);
        return found.rowCount;
      });
    expect(await rows(people.main.organisationId)).toBeGreaterThan(0);
    expect(await rows(people.secondMain.organisationId)).toBe(0);
  });

  it.each([
    ['consultant', 403],
    ['developer', 403],
    ['otherContractor', 404],
    ['outsider', 404],
  ] as const)('keeps the import from the %s', async (party, status) => {
    const main = await signedIn('main');
    const done = await applied(main, 'xer');
    const session = await signedIn(party);
    const answers = [
      await send(session, IMPORTS, { format: 'xer' }),
      await session.request('GET', `${IMPORTS}/${done.id}`),
      await send(
        session,
        `${IMPORTS}/${done.id}/apply`,
        { attachmentId: randomUUID(), defaultWbsNodeId: NODE },
        { ifMatch: 1 },
      ),
      await exported(session, done.id),
      await session.request('GET', IMPORTS),
    ];
    expect(answers.map((a) => a.statusCode)).toEqual(Array<number>(5).fill(status));
  });
});
