/** Imports of a programme file through the real routes, for the session tests. */
import { randomUUID } from 'node:crypto';
import type { ProgrammeImport } from '@pm/contracts';
import { type FileActivity, type FileProgramme, writeMspXml, writeXer } from '@pm/schedule-files';
import { expect, vi } from 'vitest';
import type { Browser } from './auth-session-harness.js';
import { BASE, NODE, people, PROJECT, read, run, send, storage, TENANT } from './programme-app.js';

export const IMPORTS = `${BASE}/imports`;
const stored = new Map<string, Uint8Array>();

/** Stands in for the object store; the upload and its scan are the attachment module's own. */
export function serveStoredFiles(): void {
  vi.spyOn(storage(), 'readBytes').mockImplementation((key) => {
    const found = stored.get(key);
    return found === undefined ? Promise.reject(new Error('no object')) : Promise.resolve(found);
  });
}

const calendar = {
  key: '1',
  name: 'Site week',
  weekdaysOff: [6, 7],
  holidays: [],
  extraWorkingDays: [],
  hoursPerDay: 8,
};

export const task = (key: string, name: string, durationDays: number): FileActivity => ({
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
export const source = (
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

export const fileOf = (format: 'xer' | 'xml', programme: FileProgramme = source()): Uint8Array =>
  format === 'xer' ? writeXer({ programme }) : writeMspXml({ programme }).bytes;

export async function open(browser: Browser, format: 'xer' | 'xml'): Promise<ProgrammeImport> {
  const response = await send(browser, IMPORTS, { format });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<ProgrammeImport>();
}

/** The row a finished upload and scan leave behind. */
export async function attach(
  importId: string,
  bytes: Uint8Array,
  status = 'clean',
): Promise<string> {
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

export async function apply(
  browser: Browser,
  importId: string,
  attachmentId: string,
  ifMatch?: number,
  discardUnmatched?: boolean,
) {
  const version = ifMatch ?? (await read(browser)).rowVersion;
  return send(
    browser,
    `${IMPORTS}/${importId}/apply`,
    { attachmentId, defaultWbsNodeId: NODE, discardUnmatched },
    { ifMatch: version },
  );
}

/** Applies and accepts whatever the file would replace: how a test gets the programme it needs. */
export async function applied(browser: Browser, format: 'xer' | 'xml', bytes = fileOf(format)) {
  const opened = await open(browser, format);
  const fileId = await attach(opened.id, bytes);
  const response = await apply(browser, opened.id, fileId, undefined, true);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<ProgrammeImport>();
}

export const exported = (browser: Browser, importId: string) =>
  browser.request('GET', `${IMPORTS}/${importId}/export`);
