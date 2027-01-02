/**
 * Reviews a company that left had started. No company receives a submittal it is reviewing; the
 * receiver takes one back from review into a draft of its own, is told when one is returned, and
 * reads the CAD files the company that left uploaded. Real sessions and rows.
 */
import type { SubmittalDetail } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { backdate } from './support/backdate.js';
import { hostedByTheConsultantWithASecondMainContractor } from './support/second-main-contractor.js';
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
  SECOND_CONTRACTOR,
  upload,
  uploaded,
  userOf,
} from './support/submittal-world.js';

let underReview: string;
let toBeReturned: string;
let leaving: string;
let cad: { submittal: string; file: string };

/** A shop drawing draft that holds a DXF its contractor uploaded. */
async function drawingDraft(): Promise<typeof cad> {
  const workPackage = await seedWorkPackage(run, {
    tenantId: IDS.tenantA,
    projectId: IDS.projectA1,
    userId: userOf('engineer'),
  });
  const created = await call('engineer', 'POST', `${BASE}/submittals`, {
    body: {
      kind: 'shop_drawing',
      titleEn: 'Grid setting out',
      disciplineCode: 'ARC',
      wbsNodeId: workPackage,
      drawingRef: 'S-101',
    },
  });
  expect(created.statusCode, created.body).toBe(201);
  const { id, revisionId, rowVersion } = created.json<SubmittalDetail>();
  const file = await uploaded(revisionId);
  await backdate(
    fixture.postgres.adminPool,
    `update grt_attachments set declared_content_type = 'image/vnd.dxf' where id = $1`,
    [file],
  );
  const named = await call('engineer', 'PUT', `${BASE}/submittals/${id}/files/${file}`, {
    body: { role: 'primary' },
    version: rowVersion,
  });
  expect(named.statusCode, named.body).toBe(200);
  return { submittal: id, file };
}

const remove = (handOverTo: string) =>
  call('lead', 'POST', `${BASE}/participants/${leaving}/removal`, {
    body: { reason: 'Left the project.', handOverTo },
  });

const openStepOf = async (id: string) =>
  (await read('resident', id)).reviewSteps.find((step) => step.status === 'open');

beforeAll(async () => {
  await startWorld();
  await join('lead');
  await join('rivalManager');
  underReview = await sent();
  toBeReturned = await sent();
  await decide('checker', underReview, { outcome: 'approved' });
  await decide('checker', toBeReturned, { outcome: 'approved' });
  await deliver();
  cad = await drawingDraft();
  await hostedByTheConsultantWithASecondMainContractor();
  const { rows } = await run<{ id: string }>(
    `select id from participants where organisation_id = $1 and project_id = $2`,
    [IDS.contractor, IDS.projectA1],
  );
  leaving = rows[0]?.id ?? '';
});

afterAll(stopWorld);

describe('a removal while reviews of the leaving company are open', () => {
  it('does not give the records to the company that is reviewing them', async () => {
    const preview = await call('lead', 'GET', `${BASE}/participants/${leaving}/removal`);
    const answer = await remove(IDS.consultant);

    const numbers = (
      await Promise.all([underReview, toBeReturned].map((id) => read('engineer', id)))
    )
      .map((each) => each.ref)
      .sort();
    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.json<{ receivers: object[] }>().receivers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          organisationId: IDS.consultant,
          blockedBy: 'REVIEWING',
          reviewing: numbers,
        }),
        expect.objectContaining({
          organisationId: SECOND_CONTRACTOR,
          blockedBy: null,
          reviewing: [],
        }),
      ]),
    );
    expect(answer.statusCode, answer.body).toBe(422);
    expect(answer.json<{ detail: string }>().detail).toContain(
      `still reviewing ${numbers.join(', ')}, which it would receive`,
    );
    // Nothing of the refused removal stayed.
    expect((await read('engineer', underReview)).state).toBe('in_review');
  });

  it('gives the receiver the CAD file the company that left uploaded', async () => {
    const removed = await remove(SECOND_CONTRACTOR);
    expect(removed.statusCode, removed.body).toBe(200);
    await deliver();

    const download = await call('rival', 'GET', `${BASE}/attachments/${cad.file}/download`);
    expect(download.statusCode, download.body).toBe(200);
  });

  it('tells the receiver when the consultant returns what the company that left had sent', async () => {
    await decide('resident', toBeReturned, {
      outcome: 'revise_and_resubmit',
      comment: 'Send the test report.',
    });
    await deliver();

    const { rows } = await run<{ id: string }>(
      `select recipient_user_id as id from notification
        where type_key = 'submittal.returned_to_holder' and record_id = $1`,
      [toBeReturned],
    );
    expect(rows.map((row) => row.id)).toContain(userOf('rival'));
  });

  it('lets the receiver recall the review, into a new draft that it sends as its own', async () => {
    const before = await read('rival', underReview);
    expect(before.actions).toContain('recall');

    const recalled = await call('rival', 'POST', `${BASE}/submittals/${underReview}/recall`, {
      version: before.rowVersion,
    });

    expect(recalled.statusCode, recalled.body).toBe(200);
    const after = await read('rival', underReview);
    expect([after.state, after.revisionNo]).toEqual(['draft', before.revisionNo + 1]);
    expect(await openStepOf(underReview)).toBeUndefined();

    await upload(underReview, undefined, 'rival');
    const submitted = await call('rival', 'POST', `${BASE}/submittals/${underReview}/submit`, {
      version: (await read('rival', underReview)).rowVersion,
    });
    expect(submitted.statusCode, submitted.body).toBe(200);
    await deliver();
    await decide('rivalManager', underReview, { outcome: 'approved' });
    await deliver();
    await decide('resident', underReview, { outcome: 'approved' });
    await deliver();
    expect((await read('rival', underReview)).state).toBe('approved');
  });
});
