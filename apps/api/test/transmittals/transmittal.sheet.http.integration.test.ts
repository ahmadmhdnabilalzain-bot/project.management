/** The sheet of a transmittal: made by the worker, read by those the transmittal is between. */
import type { TransmittalDetail, TransmittalList } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectStorage } from '../../src/platform/storage/index.js';
import {
  addRequiredFiles,
  commanded,
  create,
  call,
  decided,
  fixture,
  run,
  sentForReview,
  startStoryWith,
  stopStory,
  type Person,
} from '../document-control/submittal-story.fixture.js';
import { IDS } from '../grants/grants-fixture.js';
import { renderWorker } from '../support/render-worker.js';

const worker = renderWorker((text, values) => fixture.postgres.adminPool.query(text, values));
let id: string;
let submittal: string;

const detail = async (who: Person): Promise<TransmittalDetail> => {
  const response = await call(who, 'GET', `/transmittals/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<TransmittalDetail>();
};

const download = (who: Person, attachmentId: string) =>
  call(who, 'GET', `/attachments/${attachmentId}/download`);

const limitResidentTo = (disciplines: readonly string[] | 'all') =>
  run(`update project_member_roles set abac_conditions = $1 where role_key = 'resident_engineer'`, [
    JSON.stringify({ disciplines, locations: 'all' }),
  ]);

const firstFileOf = async (id: string): Promise<string> => {
  const { rows } = await run(
    `select f.attachment_id from submittal_files f
       join submittal_revisions r on r.id = f.submittal_revision_id
      where r.submittal_id = $1 order by f.attachment_id limit 1`,
    [id],
  );
  return (rows[0] as { attachment_id: string }).attachment_id;
};

const participantOf = async (organisationId: string): Promise<string> => {
  const { rows } = await run(
    `select id from participants where project_id = $1 and organisation_id = $2`,
    [IDS.projectA1, organisationId],
  );
  return (rows[0] as { id: string }).id;
};

beforeAll(async () => {
  await startStoryWith((builder) => {
    builder.overrideProvider(ObjectStorage).useValue(worker.storage);
  });
  submittal = await sentForReview();
  await decided('checker', submittal, { outcome: 'approved' });
  const list = await call('resident', 'GET', '/transmittals');
  id = list.json<TransmittalList>().data[0]?.id ?? '';
}, 240_000);
afterAll(stopStory);

describe('the sheet of a transmittal', () => {
  it('is asked for with the transmittal and not there until it is made', async () => {
    const { rows } = await run(
      `select template_version, status from grt_document_render_jobs
        where template = 'transmittal' and record_id = $1`,
      [id],
    );

    expect(rows).toEqual([{ template_version: 2, status: 'queued' }]);
    expect((await detail('resident')).sheetAttachmentId).toBeNull();
  });

  it('names the transmittal, the companies and what is sent', async () => {
    await worker.run(fixture.database, 'transmittal');

    const { sheetAttachmentId, ref } = await detail('resident');
    expect(sheetAttachmentId).not.toBeNull();
    const page = worker.renderer.requests.at(-1)?.bundle.indexHtml ?? '';
    for (const text of [ref ?? '?', 'Contractor', 'Consultant', 'Lobby floor stone', 'checker']) {
      expect(page).toContain(text);
    }
    expect(page).toContain('data-purpose="for_approval"');
    // The sender is no reviewer: the sheet names the role their seat holds.
    expect(page).toContain('Contractor document controller');
  });

  it('is read by both companies and by nobody else', async () => {
    const { sheetAttachmentId } = await detail('resident');
    const sheet = sheetAttachmentId ?? '';

    for (const who of ['checker', 'resident'] as const) {
      const response = await download(who, sheet);
      expect(response.statusCode, `${who} ${response.body}`).toBeLessThan(400);
    }
    for (const who of ['developer', 'stranger'] as const) {
      expect((await download(who, sheet)).statusCode, who).toBeGreaterThanOrEqual(403);
    }
  });

  it('needs every trade it lists, not only one of them', async () => {
    const other = await create({ titleEn: 'Chiller data', disciplineCode: 'MEP' });
    await addRequiredFiles(other);
    await commanded('engineer', other, 'submit');
    await decided('checker', other, { outcome: 'approved' });
    const both = [await firstFileOf(submittal), await firstFileOf(other)];
    const sent = await call('manager', 'POST', '/transmittals', {
      body: {
        purpose: 'for_information',
        recipients: [{ participantId: await participantOf(IDS.consultant), kind: 'to' }],
        items: both.map((attachmentId) => ({ attachmentId })),
      },
    });
    expect(sent.statusCode, sent.body).toBe(201);
    await worker.run(fixture.database, 'transmittal');
    const mixed = sent.json<TransmittalDetail>().id;
    const read = await call('resident', 'GET', `/transmittals/${mixed}`);
    const sheet = read.json<TransmittalDetail>().sheetAttachmentId ?? '';
    expect((await download('resident', sheet)).statusCode).toBeLessThan(400);

    for (const only of ['ARC', 'MEP']) {
      await limitResidentTo([only]);
      expect((await download('resident', sheet)).statusCode, only).toBe(404);
    }
    await limitResidentTo('all');
  });

  /** These two come last: they narrow the reviewer's role. */
  it('is read by a person whose limits cover what it lists', async () => {
    const { sheetAttachmentId } = await detail('resident');
    await limitResidentTo(['ARC']);

    const response = await download('resident', sheetAttachmentId ?? '');

    expect(response.statusCode, response.body).toBeLessThan(400);
  });

  it('is not read by a person whose limits leave out what it lists', async () => {
    const { sheetAttachmentId } = await detail('resident');
    await limitResidentTo(['MEP']);

    const response = await download('resident', sheetAttachmentId ?? '');

    expect(response.statusCode, response.body).toBeGreaterThanOrEqual(403);
  });
});
