/**
 * The host removes a contractor while another company is still busy with its records: the work that
 * company already had goes on. Real sessions, real row security, the review chain of the product.
 */
import { createHash } from 'node:crypto';
import type { RfiDetail, SubmittalDetail } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InMemoryDocumentRenderer } from '../src/platform/documents/renderer/index.js';
import { InMemoryObjectStorage } from '../src/platform/storage/index.js';
import { backdate } from './support/backdate.js';
import { renderAsked } from './support/render-asked.js';
import { seedWorkPackage } from './support/work-package.js';
import { IDS } from './grants/grants-fixture.js';
import {
  BASE,
  call,
  decide,
  deliver,
  fixture,
  join,
  read,
  run,
  sent,
  startWorld,
  stopWorld,
  uploaded,
  userOf,
} from './support/submittal-world.js';

/** The database never moves the host mark once set, so the test does with triggers off. */
async function hostedByTheConsultant(): Promise<void> {
  const client = await fixture.postgres.adminPool.connect();
  try {
    await client.query(`set session_replication_role = replica`);
    await client.query(`update participants set is_host = (organisation_id = $1)`, [
      IDS.consultant,
    ]);
  } finally {
    await client.query(`set session_replication_role = origin`);
    client.release();
  }
}

async function question(): Promise<string> {
  const response = await call('engineer', 'POST', `${BASE}/rfis`, {
    body: {
      subject: 'Facade bracket',
      question: 'Which bracket?',
      lang: 'en',
      disciplineCode: 'ARC',
      addressedOrganisationId: IDS.consultant,
    },
  });
  expect(response.statusCode, response.body).toBe(201);
  const { id, rowVersion } = response.json<RfiDetail>();
  const issued = await call('engineer', 'POST', `${BASE}/rfis/${id}/issue`, {
    version: rowVersion,
  });
  expect(issued.statusCode, issued.body).toBe(200);
  await deliver();
  return id;
}

/** A shop drawing in the register, with the submittal that asks the consultant to approve it. */
async function drawingUnderReview(): Promise<{ submittal: string; drawing: string }> {
  const workPackage = await seedWorkPackage(run, {
    tenantId: IDS.tenantA,
    projectId: IDS.projectA1,
    userId: userOf('engineer'),
  });
  const drawing = await call('checker', 'POST', `${BASE}/drawings`, {
    body: { titleEn: 'Grid', disciplineCode: 'ARC', drawingType: 'shop_drawing' },
  });
  expect(drawing.statusCode, drawing.body).toBe(201);
  const { id: drawingId, ref } = drawing.json<{ id: string; ref: string }>();
  const created = await call('engineer', 'POST', `${BASE}/submittals`, {
    body: {
      kind: 'shop_drawing',
      titleEn: 'Grid setting out',
      disciplineCode: 'ARC',
      wbsNodeId: workPackage,
      drawingRef: ref,
    },
  });
  expect(created.statusCode, created.body).toBe(201);
  const { id, revisionId } = created.json<SubmittalDetail>();
  for (const role of ['primary', 'compliance_statement', 'supporting']) {
    const { rowVersion } = await read('engineer', id);
    const named = await call(
      'engineer',
      'PUT',
      `${BASE}/submittals/${id}/files/${await uploaded(revisionId)}`,
      { body: { role }, version: rowVersion },
    );
    expect(named.statusCode, named.body).toBe(200);
  }
  const submitted = await call('engineer', 'POST', `${BASE}/submittals/${id}/submit`, {
    version: (await read('engineer', id)).rowVersion,
  });
  expect(submitted.statusCode, submitted.body).toBe(200);
  await deliver();
  const revision = await call('checker', 'POST', `${BASE}/drawings/${drawingId}/revisions`, {
    body: { reasonForIssue: 'First issue', sourceSubmittalRevisionId: revisionId },
  });
  expect(revision.statusCode, revision.body).toBe(201);
  await decide('checker', id, { outcome: 'approved' });
  await deliver();
  return { submittal: id, drawing: drawingId };
}

async function rfi(id: string): Promise<RfiDetail> {
  const response = await call('resident', 'GET', `${BASE}/rfis/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<RfiDetail>();
}

beforeAll(async () => {
  await startWorld();
  await join('lead');
});

afterAll(stopWorld);

describe('a removal while the receiver is busy with the records', () => {
  it('leaves it to decide the review it has and to answer what it was asked', async () => {
    const submittal = await sent();
    const returned = await sent();
    await decide('checker', submittal, { outcome: 'approved' });
    await decide('checker', returned, { outcome: 'approved' });
    await deliver();
    const asked = await question();
    const onSite = await drawingUnderReview();
    await hostedByTheConsultant();
    const { rows } = await run<{ id: string }>(
      `select id from participants where organisation_id = $1 and project_id = $2`,
      [IDS.contractor, IDS.projectA1],
    );

    const removed = await call('lead', 'POST', `${BASE}/participants/${rows[0]?.id}/removal`, {
      body: { reason: 'Left the project.', handOverTo: IDS.consultant },
    });

    expect(removed.statusCode, removed.body).toBe(200);
    await deliver();
    const open = await rfi(asked);
    expect(open).toMatchObject({ state: 'open', toBeSentAgain: false });
    // With a file: answering gives the file to the readers, and the author is gone.
    const holder = await call('resident', 'PUT', `${BASE}/rfis/${asked}/answer-files`);
    expect(holder.statusCode, holder.body).toBe(200);
    const recordId = holder.json<{ id: string }>().id;
    const attached = await call('resident', 'POST', `${BASE}/attachments`, {
      body: {
        recordType: 'rfi_answer',
        recordId,
        filename: 'marked-drawing.pdf',
        contentType: 'application/pdf',
        sizeBytes: 2048,
      },
    });
    expect(attached.statusCode, attached.body).toBe(201);
    // The verdict of the checks, which no worker gives in this test.
    await backdate(
      fixture.postgres.adminPool,
      `update grt_attachments set status = $2, sha256 = repeat('a', 64) where record_id = $1`,
      [recordId, 'clean'],
    );
    const answered = await call('resident', 'POST', `${BASE}/rfis/${asked}/answer`, {
      version: open.rowVersion,
      body: { body: 'Type B.', lang: 'en' },
    });
    expect(answered.statusCode, answered.body).toBe(200);
    const seen = await rfi(asked);
    expect(seen.state).toBe('answered');
    await decide('resident', submittal, { outcome: 'approved' });
    await deliver();
    expect((await read('resident', submittal)).state).toBe('approved');

    // A shop drawing that was under the receiver's review: it decides, and reads the sheet.
    await decide('resident', onSite.submittal, { outcome: 'approved' });
    await deliver();
    expect((await read('resident', onSite.submittal)).state).toBe('approved');
    const sheet = await call('resident', 'GET', `${BASE}/drawings/${onSite.drawing}`);
    expect(sheet.statusCode, sheet.body).toBe(200);
    expect(sheet.body).toContain('First issue');

    // The stamped file of an answer given after its author left. The copies carry the hash of
    // the bytes the worker will read.
    const copy = new TextEncoder().encode('%PDF canonical copy of the data sheet');
    await backdate(
      fixture.postgres.adminPool,
      `update grt_attachments set sha256 = $1 where origin = 'generated'`,
      [createHash('sha256').update(copy).digest('hex')],
    );
    await renderAsked(fixture, run, {
      storage: new InMemoryObjectStorage(),
      renderer: new InMemoryDocumentRenderer(),
      copy,
    });
    expect((await read('resident', submittal)).stampedFiles).toMatchObject([{ state: 'ready' }]);

    // Returned to an author who is gone: the answer still goes through, and the receiver reads it.
    await decide('resident', returned, {
      outcome: 'revise_and_resubmit',
      comment: 'Send the test report.',
    });
    await deliver();
    expect((await read('resident', returned)).state).toBe('returned');
  });
});
