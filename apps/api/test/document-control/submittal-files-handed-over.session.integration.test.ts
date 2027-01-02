/**
 * The files of an unsent draft after its company left and another took it over: the new holder can
 * re-role them or take them off, and what it took off reaches nobody. The row of an upload stays
 * its uploader's (row security), so taking one off retires nothing. Real application and sessions.
 */
import type { AttachmentListResponse, SubmittalDetail } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handedTo } from '../support/handed-to.js';
import {
  addFile,
  call,
  create,
  decided,
  fixture,
  IDS_OF,
  read,
  run,
  startStory,
  stopStory,
  uploaded,
} from './submittal-story.fixture.js';
import { addTradeNode, askPdf, convert, storedDxf } from './drawing-conversion.story.js';

beforeAll(async () => {
  await startStory();
}, 300_000);
afterAll(stopStory);

/** A draft of the first contractor with files, handed to the other contractor. */
async function handedDraft() {
  const id = await create();
  const datasheet = await addFile(id, 'datasheet');
  const statement = await addFile(id, 'compliance_statement');
  const unnamed = await uploaded((await read('engineer', id)).revisionId);
  await handedTo(fixture.postgres.adminPool, IDS_OF.stranger, id);
  return { id, datasheet, statement, unnamed };
}

const versionOf = async (id: string) => (await read('stranger', id)).rowVersion;

async function setRole(id: string, file: string, role: string) {
  return call('stranger', 'PUT', `/submittals/${id}/files/${file}`, {
    body: { role },
    version: await versionOf(id),
  });
}

async function takeOff(id: string, file: string) {
  return call('stranger', 'DELETE', `/submittals/${id}/files/${file}`, {
    version: await versionOf(id),
  });
}

async function ownFile(id: string, role: string): Promise<string> {
  const file = await uploaded((await read('stranger', id)).revisionId, true, 'stranger');
  expect((await setRole(id, file, role)).statusCode).toBe(200);
  return file;
}

const statusOf = async (file: string): Promise<string> => {
  const { rows } = await run('select status from grt_attachments where id = $1', [file]);
  return (rows as { status: string }[])[0]?.status ?? '';
};

describe('the files of a draft that was handed over', () => {
  it('take another role', async () => {
    const { id, statement } = await handedDraft();

    const changed = await setRole(id, statement, 'test_report');

    expect(changed.statusCode, changed.body).toBe(200);
    const files = changed.json<SubmittalDetail>().files;
    expect(files.find((file) => file.attachmentId === statement)?.role).toBe('test_report');
  });

  it('are taken off, and the upload of the company that left is kept', async () => {
    const { id, datasheet, statement } = await handedDraft();

    const removed = await takeOff(id, datasheet);

    expect(removed.statusCode, removed.body).toBe(200);
    expect(removed.json<SubmittalDetail>().files.map((file) => file.attachmentId)).toEqual([
      statement,
    ]);
    expect(await statusOf(datasheet)).toBe('clean');
    // Off the list, it is not the holder's to name again.
    expect((await setRole(id, datasheet, 'datasheet')).statusCode).toBe(422);
    expect((await takeOff(id, datasheet)).statusCode).toBe(404);
  });

  it('do not name an upload the draft never listed', async () => {
    const { id, unnamed } = await handedDraft();

    expect((await setRole(id, unnamed, 'datasheet')).statusCode).toBe(422);
    expect((await takeOff(id, unnamed)).statusCode).toBe(404);
  });

  it('that were taken off neither hold up the send nor reach the reviewer', async () => {
    const { id, datasheet, statement, unnamed } = await handedDraft();
    expect((await takeOff(id, datasheet)).statusCode).toBe(200);
    const fresh = await ownFile(id, 'datasheet');

    const sent = await call('stranger', 'POST', `/submittals/${id}/submit`, {
      version: await versionOf(id),
    });

    expect(sent.statusCode, sent.body).toBe(200);
    await decided('strangerChecker', id, { outcome: 'approved' });
    const { revisionId } = sent.json<SubmittalDetail>();
    const listed = await call(
      'resident',
      'GET',
      `/attachments?recordType=submittal_revision&recordId=${revisionId}`,
    );
    expect(listed.statusCode, listed.body).toBe(200);
    const seen = listed.json<AttachmentListResponse>().items.map((item) => item.id);
    expect(seen).toEqual(expect.arrayContaining([statement, fresh]));
    expect(seen).not.toContain(datasheet);
    expect(seen).not.toContain(unnamed);
    for (const hidden of [datasheet, unnamed]) {
      expect((await call('resident', 'GET', `/attachments/${hidden}`)).statusCode).toBe(404);
    }
    const { rows } = await run(
      `select j.result_attachment_id as id from grt_document_jobs j where j.attachment_id = $1`,
      [datasheet],
    );
    const copy = (rows as { id: string }[])[0]?.id ?? '';
    expect(seen).not.toContain(copy);
    expect((await call('resident', 'GET', `/attachments/${copy}`)).statusCode).toBe(404);
    expect((await call('resident', 'GET', `/attachments/${statement}`)).statusCode).toBe(200);
  });

  it('keep the PDF made from a drawing that was set aside from the reviewer', async () => {
    const id = await create();
    const { revisionId } = await read('engineer', id);
    const dxf = await storedDxf(revisionId);
    await askPdf(revisionId, dxf);
    await convert(dxf);
    await handedTo(fixture.postgres.adminPool, IDS_OF.stranger, id);
    await ownFile(id, 'datasheet');
    await ownFile(id, 'compliance_statement');
    const sent = await call('stranger', 'POST', `/submittals/${id}/submit`, {
      version: await versionOf(id),
    });
    expect(sent.statusCode, sent.body).toBe(200);
    await decided('strangerChecker', id, { outcome: 'approved' });

    const { rows } = await run(
      `select result_attachment_id as id from grt_conversion_jobs where attachment_id = $1`,
      [dxf],
    );
    const pdf = (rows as { id: string | null }[])[0]?.id ?? '';
    expect(pdf).not.toBe('');
    for (const hidden of [dxf, pdf]) {
      expect((await call('resident', 'GET', `/attachments/${hidden}`)).statusCode).toBe(404);
    }
  });

  it('are not compared by a holder that did not upload the drawing', async () => {
    const wbsNodeId = await addTradeNode();
    const id = await create({ kind: 'shop_drawing', wbsNodeId, drawingRef: 'S-101' });
    const { revisionId, rowVersion } = await read('engineer', id);
    const dxf = await storedDxf(revisionId);
    await askPdf(revisionId, dxf);
    const named = await call('engineer', 'PUT', `/submittals/${id}/files/${dxf}`, {
      body: { role: 'primary' },
      version: rowVersion,
    });
    expect(named.statusCode, named.body).toBe(200);
    await convert(dxf);
    await handedTo(fixture.postgres.adminPool, IDS_OF.stranger, id);

    const compared = await call('stranger', 'PUT', `/submittals/${id}/files/${dxf}/comparison`, {
      version: await versionOf(id),
    });

    expect(compared.statusCode, compared.body).toBe(404);
    const audited = await run(
      `select 1 from audit_event where record_id = $1 and action = 'submittal.conversion_confirmed'`,
      [id],
    );
    expect(audited.rows).toHaveLength(0);
  });

  it('of the holder itself are retired when taken off, as before', async () => {
    const { id } = await handedDraft();
    const own = await ownFile(id, 'test_report');

    expect((await takeOff(id, own)).statusCode).toBe(200);
    expect(await statusOf(own)).toBe('deleted');
  });
});
