/**
 * Files on an answer (M02-9a): a consultant answers with a marked drawing. They are the answering
 * company's alone until the answer is sent, then read with it, and fixed.
 */
import { randomUUID } from 'node:crypto';
import type { RfiDetail } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import { backdate } from '../support/backdate.js';
import { call, fixture, startStory, stopStory, type Person } from './submittal-story.fixture.js';

beforeAll(startStory);
afterAll(stopStory);

async function read(who: Person, id: string): Promise<RfiDetail> {
  const response = await call(who, 'GET', `/rfis/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<RfiDetail>();
}

async function command(who: Person, id: string, verb: string, body?: object) {
  const { rowVersion } = await read('engineer', id);
  return call(who, 'POST', `/rfis/${id}/${verb}`, {
    version: rowVersion,
    ...(body === undefined ? {} : { body }),
  });
}

async function done(who: Person, id: string, verb: string, body?: object): Promise<RfiDetail> {
  const response = await command(who, id, verb, body);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<RfiDetail>();
}

async function sent(): Promise<string> {
  const response = await call('engineer', 'POST', '/rfis', {
    body: {
      subject: 'Slab penetration sizes',
      question: 'Are the sizes on the sketch acceptable?',
      lang: 'en',
      disciplineCode: 'ARC',
      addressedOrganisationId: IDS.consultant,
    },
  });
  expect(response.statusCode, response.body).toBe(201);
  const { id } = response.json<RfiDetail>();
  await done('engineer', id, 'issue');
  return id;
}

const openFiles = (who: Person, id: string) => call(who, 'PUT', `/rfis/${id}/answer-files`);

async function filesOf(who: Person, id: string): Promise<string> {
  const response = await openFiles(who, id);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<{ id: string }>().id;
}

const attach = (who: Person, recordId: string) =>
  call(who, 'POST', '/attachments', {
    body: {
      recordType: 'rfi_answer',
      recordId,
      filename: 'marked-drawing.pdf',
      contentType: 'application/pdf',
      sizeBytes: 2048,
    },
  });

const listing = async (who: Person, recordId: string) =>
  (await call(who, 'GET', `/attachments?recordType=rfi_answer&recordId=${recordId}`)).statusCode;

const answer = { body: 'As marked on the drawing.', lang: 'en' };

/** The verdict of the checks, which no worker gives in this test. */
const judged = (holder: string, status: string) =>
  backdate(
    fixture.postgres.adminPool,
    `update grt_attachments set status = $2, sha256 = repeat('a', 64) where record_id = $1
       and status <> 'deleted'`,
    [holder, status],
  );

describe('files on an answer', () => {
  it('are the answering company’s alone until the answer is sent', async () => {
    const id = await sent();
    const holder = await filesOf('resident', id);

    expect(await filesOf('resident', id)).toBe(holder);
    expect((await attach('resident', holder)).statusCode).toBe(201);
    for (const who of ['engineer', 'manager', 'developer', 'stranger'] as const) {
      expect(await listing(who, holder), who).toBe(404);
      expect((await attach(who, holder)).statusCode, who).toBeGreaterThanOrEqual(403);
    }
  });

  it('are read with the answer by the company that asked and the client’s side, and fixed', async () => {
    const id = await sent();
    const holder = await filesOf('resident', id);
    await attach('resident', holder);
    await judged(holder, 'clean');

    const answered = await done('resident', id, 'answer', answer);

    expect(answered.entries).toMatchObject([{ kind: 'answer', filesRecordId: holder }]);
    expect((await read('engineer', id)).entries[0]?.id).toBe(holder);
    for (const who of ['resident', 'engineer', 'developer'] as const) {
      expect(await listing(who, holder), who).toBe(200);
      expect((await attach(who, holder)).statusCode, who).toBeGreaterThanOrEqual(403);
    }
    expect(await listing('stranger', holder)).toBe(404);
  });

  it.each([
    ['pending_upload', 'RFI_FILES_BEING_CHECKED'],
    ['quarantined', 'RFI_FILES_BEING_CHECKED'],
    ['infected', 'RFI_FILE_REFUSED'],
    ['scan_failed', 'RFI_FILE_REFUSED'],
    ['rejected', 'RFI_FILE_REFUSED'],
  ])('hold the answer back while one is %s', async (status, code) => {
    const id = await sent();
    const holder = await filesOf('resident', id);
    await attach('resident', holder);
    if (status !== 'pending_upload') await judged(holder, status);

    const response = await command('resident', id, 'answer', answer);

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json<{ code: string }>().code).toBe(code);
    expect((await read('resident', id)).state).toBe('open');
  });

  it('can be taken off by their company before the answer, and by nobody else', async () => {
    const id = await sent();
    const holder = await filesOf('resident', id);
    const file = (await attach('resident', holder)).json<{ attachment: { id: string } }>();
    const remove = (who: Person) =>
      call(who, 'DELETE', `/rfis/${id}/answer-files/${file.attachment.id}`);

    for (const who of ['engineer', 'developer', 'stranger'] as const) {
      expect((await remove(who)).statusCode, who).toBeGreaterThanOrEqual(403);
    }
    expect((await read('resident', id)).answerFilesRecordId).toBe(holder);
    expect((await read('engineer', id)).answerFilesRecordId).toBeNull();
    const removed = await remove('resident');
    expect(removed.statusCode, removed.body).toBe(204);
    expect((await remove('resident')).statusCode).toBe(404);

    const answered = await done('resident', id, 'answer', answer);

    expect(answered.answerFilesRecordId).toBeNull();
    expect((await remove('resident')).statusCode).toBe(422);
  });

  it('stay with their own answer when another is given', async () => {
    const id = await sent();
    const first = await filesOf('resident', id);
    await done('resident', id, 'answer', answer);
    await done('manager', id, 'reopen', { body: 'No level given.', lang: 'en' });

    const second = await filesOf('resident', id);
    const answered = await done('resident', id, 'answer', answer);

    expect(second).not.toBe(first);
    expect(answered.entries.map((entry) => entry.filesRecordId)).toEqual([first, null, second]);
  });

  it('are not promised by an answer that had none', async () => {
    const id = await sent();

    const answered = await done('resident', id, 'answer', answer);

    expect(answered.entries).toMatchObject([{ filesRecordId: null }]);
  });

  it('are opened only by who may answer, while an answer is awaited', async () => {
    const id = await sent();

    for (const who of ['engineer', 'manager', 'developer'] as const) {
      expect((await openFiles(who, id)).statusCode, who).toBe(403);
    }
    expect((await openFiles('stranger', id)).statusCode).toBeGreaterThanOrEqual(403);
    await done('resident', id, 'answer', answer);
    expect((await openFiles('resident', id)).statusCode).toBe(422);
  });

  it('cannot be opened past the routes by another company', async () => {
    const id = await sent();
    for (const party of [IDS.contractor, IDS.client]) {
      await expect(
        fixture.asParty(party, (tx) =>
          tx.execute(
            `insert into rfi_answers (id, tenant_id, project_id, rfi_id, owner_org_id)
             select '${randomUUID()}', tenant_id, project_id, id, '${party}'
               from rfis where id = '${id}'`,
          ),
        ),
        party,
      ).rejects.toMatchObject({ cause: { code: '23514' } });
    }
  });
});
