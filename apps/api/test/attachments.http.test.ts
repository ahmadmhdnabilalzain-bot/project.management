import { problemDetailsSchema } from '@pm/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AttachmentCompletionBusyError,
  AttachmentCompletionCapacityError,
} from '../src/modules/attachments/attachment.errors.js';
import { AttachmentAccessPolicy } from '../src/modules/attachments/attachment.ports.js';
import { AttachmentService } from '../src/modules/attachments/attachment.service.js';
import {
  as,
  base,
  BODY,
  closeApp,
  createSlot,
  engineer,
  MISSING_ID,
  pendingKey,
  start,
} from './support/attachments-http-app.js';
import { PROJECT_1, PROJECT_2, TENANT_A, UPLOADED_SHA256 } from './support/attachments-fixtures.js';

afterEach(closeApp);

describe('attachments HTTP API: deny by default', () => {
  it.each([
    ['POST', base()],
    ['POST', `${base()}/${MISSING_ID}/complete`],
    ['GET', `${base()}/${MISSING_ID}`],
    ['GET', `${base()}/${MISSING_ID}/download`],
    ['GET', `${base()}?recordType=site_query&recordId=${MISSING_ID}`],
  ])('%s %s answers 401 without a session', async (method, url) => {
    const { app: running } = await start();

    const response = await running.inject({
      method: method as 'GET' | 'POST',
      url,
      ...(method === 'POST' && url === base() ? { payload: BODY } : {}),
    });

    expect(response.statusCode).toBe(401);
    expect(problemDetailsSchema.parse(response.json())).toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('refuses a filename that carries an amount: the record is project-wide (conventions 7.8)', async () => {
    const running = await start();

    const response = await running.app.inject({
      method: 'POST',
      url: base(),
      headers: engineer,
      payload: { ...BODY, filename: 'Invoice AED 5,000.pdf' },
    });

    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ code: 'MONEY_IN_TEXT', params: { field: 'filename' } });
  });

  it('refuses the removed unversioned routes', async () => {
    const { app: running } = await start();

    const response = await running.inject({
      method: 'POST',
      url: '/api/v1/attachments',
      headers: engineer,
      payload: BODY,
    });

    expect(response.statusCode).toBe(404);
  });
});

describe('attachments HTTP API: upload, confirm, scan, download', () => {
  it('runs the whole flow and never exposes the tenant, uploader or storage key', async () => {
    const running = await start();

    const { response, attachment } = await createSlot(running);
    expect(response.statusCode).toBe(201);
    const body = response.json<{
      attachment: Record<string, unknown>;
      upload: { method: string; headers: Record<string, string> };
    }>();
    expect(body.upload).toMatchObject({ method: 'PUT', headers: { 'content-length': '2048' } });
    expect(Object.keys(body.attachment).sort()).toEqual([
      'contentType',
      'createdAt',
      'filename',
      'id',
      'projectId',
      'recordId',
      'recordType',
      'refusalReason',
      'sizeBytes',
      'status',
    ]);
    expect(body.attachment['projectId']).toBe(PROJECT_1);

    const early = await running.app.inject({
      method: 'POST',
      url: `${base()}/${attachment.id}/complete`,
      headers: engineer,
      payload: { sha256: UPLOADED_SHA256 },
    });
    expect(early.statusCode).toBe(422);
    expect(early.json<{ code: string }>().code).toBe('UPLOAD_INCOMPLETE');

    running.storage.simulateUpload(pendingKey(attachment.id), 2048, 'application/pdf');
    const completed = await running.app.inject({
      method: 'POST',
      url: `${base()}/${attachment.id}/complete`,
      headers: engineer,
      payload: { sha256: UPLOADED_SHA256 },
    });
    expect(completed.statusCode).toBe(200);
    expect(completed.json<{ status: string }>().status).toBe('clean');

    const download = await running.app.inject({
      method: 'GET',
      url: `${base()}/${attachment.id}/download`,
      headers: engineer,
    });
    expect(download.statusCode).toBe(200);
    expect(download.json()).toMatchObject({
      filename: 'Site plan.pdf',
      download: { method: 'GET' },
    });
    const metadata = await running.app.inject({
      method: 'GET',
      url: `${base()}/${attachment.id}`,
      headers: engineer,
    });
    expect(metadata.json<{ status: string }>().status).toBe('clean');
  });

  it('never serves an infected file: the scan marks it infected, removes the object, and download is 404', async () => {
    const running = await start();
    running.scanner.next = 'infected';
    const { attachment } = await createSlot(running);
    running.storage.simulateUpload(pendingKey(attachment.id), 2048, 'application/pdf');

    const completed = await running.app.inject({
      method: 'POST',
      url: `${base()}/${attachment.id}/complete`,
      headers: engineer,
      payload: { sha256: UPLOADED_SHA256 },
    });
    const download = await running.app.inject({
      method: 'GET',
      url: `${base()}/${attachment.id}/download`,
      headers: engineer,
    });

    expect(completed.json<{ status: string }>().status).toBe('infected');
    expect(running.storage.keys()).toEqual([]);
    expect(download.statusCode).toBe(404);
  });

  it('reports a failed scan, serves nothing, and serves the file after a successful retry', async () => {
    const running = await start();
    running.scanner.next = 'fail';
    const { attachment } = await createSlot(running);
    running.storage.simulateUpload(pendingKey(attachment.id), 2048, 'application/pdf');
    const complete = () =>
      running.app.inject({
        method: 'POST',
        url: `${base()}/${attachment.id}/complete`,
        headers: engineer,
        payload: { sha256: UPLOADED_SHA256 },
      });
    const download = () =>
      running.app.inject({
        method: 'GET',
        url: `${base()}/${attachment.id}/download`,
        headers: engineer,
      });

    const failed = await complete();
    const whileFailed = await download();
    running.scanner.next = 'clean';
    const retried = await complete();
    const afterRetry = await download();

    expect(failed.json<{ status: string }>().status).toBe('scan_failed');
    expect(whileFailed.statusCode).toBe(404);
    expect(retried.json<{ status: string }>().status).toBe('clean');
    expect(afterRetry.statusCode).toBe(200);
  });

  it('rejects an upload that differs from its declaration with 422 UPLOAD_CONTENT_MISMATCH', async () => {
    const running = await start();
    const { attachment } = await createSlot(running);
    running.storage.simulateUpload(pendingKey(attachment.id), 4096, 'application/pdf');

    const response = await running.app.inject({
      method: 'POST',
      url: `${base()}/${attachment.id}/complete`,
      headers: engineer,
      payload: { sha256: UPLOADED_SHA256 },
    });
    const after = await running.app.inject({
      method: 'GET',
      url: `${base()}/${attachment.id}`,
      headers: engineer,
    });

    expect(response.statusCode).toBe(422);
    expect(response.json<{ code: string }>().code).toBe('UPLOAD_CONTENT_MISMATCH');
    expect(after.json<{ status: string }>().status).toBe('rejected');
  });
});

describe('attachments HTTP API: confirming once per Idempotency-Key', () => {
  const uploaded = async () => {
    const running = await start();
    const { attachment } = await createSlot(running);
    running.storage.simulateUpload(pendingKey(attachment.id), 2048, 'application/pdf');
    const complete = (headers: Record<string, string> = {}, sha256 = UPLOADED_SHA256) =>
      running.app.inject({
        method: 'POST',
        url: `${base()}/${attachment.id}/complete`,
        headers: { ...engineer, 'idempotency-key': '"confirm-1"', ...headers },
        payload: { sha256 },
      });
    return { running, complete };
  };

  it('repeats the first answer to a retry, even after the record stopped taking files', async () => {
    const { running, complete } = await uploaded();

    const first = await complete();
    // As once the record is submitted: still readable, closed to new files.
    vi.spyOn(running.app.get(AttachmentAccessPolicy), 'canAttach').mockResolvedValue(false);
    const retry = await complete();

    expect([first.statusCode, retry.statusCode]).toEqual([200, 200]);
    expect(retry.json()).toEqual(first.json());
    expect(retry.headers['idempotent-replayed']).toBe('true');
  });

  it('refuses a replay once the caller can no longer see the file', async () => {
    const { running, complete } = await uploaded();

    const first = await complete();
    vi.spyOn(running.app.get(AttachmentAccessPolicy), 'canView').mockResolvedValue(false);
    const retry = await complete();

    expect([first.statusCode, retry.statusCode]).toEqual([200, 404]);
    expect(retry.json<{ code: string }>().code).toBe('NOT_FOUND');
    expect(retry.headers['idempotent-replayed']).toBeUndefined();
    expect(retry.body).not.toContain(first.json<{ filename: string }>().filename);
  });

  it('refuses the key for another request', async () => {
    const { complete } = await uploaded();

    await complete();
    const other = await complete({}, 'a'.repeat(64));

    expect(other.statusCode).toBe(422);
    expect(other.json<{ code: string }>().code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('keeps no answer while the file has no verdict, so the retry scans again', async () => {
    const { running, complete } = await uploaded();
    running.scanner.next = 'fail';

    const failed = await complete();
    running.scanner.next = 'clean';
    const retried = await complete();

    expect(failed.json<{ status: string }>().status).toBe('scan_failed');
    expect(retried.json<{ status: string }>().status).toBe('clean');
  });
});

describe('attachments HTTP API: input', () => {
  it.each([
    [
      'a type outside the allow-list',
      { contentType: 'text/html' },
      415,
      'ATTACHMENT_TYPE_NOT_ACCEPTED',
    ],
    ['a size over the limit', { sizeBytes: 999_999_999_999 }, 413, 'PAYLOAD_TOO_LARGE'],
    ['a non-uuid record id', { recordId: 'nope' }, 400, 'VALIDATION_FAILED'],
    ['a zero size', { sizeBytes: 0 }, 400, 'VALIDATION_FAILED'],
    ['an unknown field', { tenantId: TENANT_A }, 400, 'VALIDATION_FAILED'],
    ['a project id in the body', { projectId: PROJECT_2 }, 400, 'VALIDATION_FAILED'],
  ])('refuses %s', async (_label, patch, status, code) => {
    const running = await start();

    const response = await running.app.inject({
      method: 'POST',
      url: base(),
      headers: engineer,
      payload: { ...BODY, ...patch },
    });

    expect(response.statusCode).toBe(status);
    expect(response.json<{ code: string }>().code).toBe(code);
  });

  it.each([
    ['no body', undefined],
    ['no hash', {}],
    ['a short hash', { sha256: 'ab' }],
    ['an uppercase hash', { sha256: UPLOADED_SHA256.toUpperCase() }],
    ['an unknown field', { sha256: UPLOADED_SHA256, storageKey: 't/x' }],
  ])('refuses to complete with %s', async (_label, payload) => {
    const running = await start();

    const response = await running.app.inject({
      method: 'POST',
      url: `${base()}/${MISSING_ID}/complete`,
      headers: engineer,
      ...(payload === undefined ? {} : { payload }),
    });

    expect(response.statusCode).toBe(400);
    expect(response.json<{ code: string }>().code).toBe('VALIDATION_FAILED');
  });

  it.each<[number, string, Error]>([
    [429, 'RATE_LIMITED', new AttachmentCompletionBusyError(10)],
    [503, 'SERVICE_UNAVAILABLE', new AttachmentCompletionCapacityError(10)],
  ])('answers %i %s with Retry-After when a completion is refused', async (status, code, error) => {
    const running = await start();
    vi.spyOn(running.app.get(AttachmentService), 'completeUpload').mockRejectedValueOnce(error);

    const response = await running.app.inject({
      method: 'POST',
      url: `${base()}/${MISSING_ID}/complete`,
      headers: engineer,
      payload: { sha256: UPLOADED_SHA256 },
    });

    expect(response.statusCode).toBe(status);
    expect(response.json<{ code: string }>().code).toBe(code);
    expect(response.headers['retry-after']).toBe('10');
  });

  it('rejects a malformed attachment id with 400', async () => {
    const running = await start();

    const response = await running.app.inject({
      method: 'GET',
      url: `${base()}/not-a-uuid`,
      headers: engineer,
    });

    expect(response.statusCode).toBe(400);
  });

  it('answers 404 for a malformed project id: no role of the caller matches it, so the gate refuses first', async () => {
    const running = await start();

    const response = await running.app.inject({
      method: 'GET',
      url: `/api/v1/projects/not-a-uuid/attachments/${MISSING_ID}`,
      headers: engineer,
    });

    expect(response.statusCode).toBe(404);
  });
});

describe('attachments HTTP API: the files of one record', () => {
  const listUrl = (query: Record<string, string>) =>
    `${base()}?${new URLSearchParams(query).toString()}`;
  const ofRecord = { recordType: BODY.recordType, recordId: BODY.recordId };

  it('answers the record’s files a page at a time', async () => {
    const running = await start();
    const first = await createSlot(running);
    const second = await createSlot(running);

    const page = await running.app.inject({
      method: 'GET',
      url: listUrl({ ...ofRecord, limit: '1' }),
      headers: engineer,
    });
    expect(page.statusCode).toBe(200);
    const body = page.json<{ items: { id: string }[]; nextCursor: string }>();
    const rest = await running.app.inject({
      method: 'GET',
      url: listUrl({ ...ofRecord, limit: '1', cursor: body.nextCursor }),
      headers: engineer,
    });
    const last = rest.json<{ items: { id: string }[]; nextCursor: string | null }>();

    expect([...body.items, ...last.items].map(({ id }) => id).sort()).toEqual(
      [first.attachment.id, second.attachment.id].sort(),
    );
    expect(last.nextCursor).toBeNull();
    expect(Object.keys(body.items[0] ?? {})).not.toContain('storageKey');
  });

  it.each([
    ['a limit above the maximum', { ...ofRecord, limit: '201' }],
    ['a cursor of no list', { ...ofRecord, cursor: 'nonsense' }],
    ['no record', { recordType: 'site_query' }],
    ['an unknown parameter', { ...ofRecord, offset: '1' }],
  ])('refuses %s', async (_what, query) => {
    const running = await start();

    const response = await running.app.inject({
      method: 'GET',
      url: listUrl(query),
      headers: engineer,
    });

    expect(response.statusCode).toBe(400);
  });

  it('is 404 for a record that does not exist', async () => {
    const running = await start();

    const response = await running.app.inject({
      method: 'GET',
      url: listUrl({ recordType: 'site_query', recordId: MISSING_ID }),
      headers: engineer,
    });

    expect(response.statusCode).toBe(404);
  });
});

describe('attachments HTTP API: a cursor belongs to its list', () => {
  const ofRecord = { recordType: BODY.recordType, recordId: BODY.recordId, limit: '1' };

  it.each([
    ['another project', PROJECT_2, {}],
    ['another record', PROJECT_1, { recordId: MISSING_ID }],
    ['another kind of record', PROJECT_1, { recordType: 'other' }],
  ])('is refused under %s', async (_what, projectId, change) => {
    const running = await start();
    await createSlot(running);
    await createSlot(running);
    const list = (project: string, query: Record<string, string>) =>
      running.app.inject({
        method: 'GET',
        url: `${base(project)}?${new URLSearchParams(query).toString()}`,
        headers: as({ role: 'site_engineer', projectId: project }),
      });
    const { nextCursor } = (await list(PROJECT_1, ofRecord)).json<{ nextCursor: string }>();

    const response = await list(projectId, { ...ofRecord, ...change, cursor: nextCursor });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      errors: [{ path: 'cursor', message: 'CURSOR_INVALID' }],
    });
  });
});
