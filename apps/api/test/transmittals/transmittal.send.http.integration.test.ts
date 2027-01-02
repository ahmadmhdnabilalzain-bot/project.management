import type { TransmittalChoices } from '@pm/contracts';
/** Transmittals a person sends, by hand and from a list, through real sessions. */
import type { TransmittalDetail, TransmittalList } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  fixture,
  create,
  addFile,
  call,
  decided,
  OTHER_CONTRACTOR,
  read,
  run,
  sentForReview,
  startStory,
  stopStory,
  userOf,
} from '../document-control/submittal-story.fixture.js';
import { IDS } from '../grants/grants-fixture.js';
import { storeDrawingFile } from '../support/drawing-files.js';

type Who = Parameters<typeof call>[0];

const participants = new Map<string, string>();
const participant = (organisation: string): string => participants.get(organisation) ?? '';
let submittal: string;
let file: string;
let drawings = 0;

beforeAll(async () => {
  await startStory();
  const { rows } = await run(`select id, organisation_id from participants where project_id = $1`, [
    IDS.projectA1,
  ]);
  for (const row of rows as { id: string; organisation_id: string }[]) {
    participants.set(row.organisation_id, row.id);
  }
  // Forwarded to the consultant, who may read it from then on.
  submittal = await sentForReview();
  await decided('checker', submittal, { outcome: 'approved' });
  const { revisionId } = await read('engineer', submittal);
  const found = await run(
    `select attachment_id from submittal_files where submittal_revision_id = $1
      order by attachment_id limit 1`,
    [revisionId],
  );
  file = (found.rows[0] as { attachment_id: string }).attachment_id;
}, 240_000);
afterAll(stopStory);

const manual = (to: string = IDS.consultant, attachmentId: string = file) => ({
  purpose: 'for_information',
  responseRequiredBy: '2030-01-31',
  recipients: [{ participantId: participant(to), kind: 'to' }],
  items: [{ attachmentId }],
});
const send = (who: Who, body: object, key?: string) =>
  call(who, 'POST', '/transmittals', { body, ...(key === undefined ? {} : { key }) });
const fromList = (who: Who, body: object) => call(who, 'POST', '/transmittals/from-list', { body });
const sentByHand = async (who: Who): Promise<number> => {
  const response = await call(who, 'GET', '/transmittals?limit=100');
  expect(response.statusCode, response.body).toBe(200);
  return response.json<TransmittalList>().data.filter((row) => row.origin !== 'automatic').length;
};
/** A contractor's drawing with a clean file, left in the given container. */
async function drawingWithRevision(container: 'wip' | 'shared'): Promise<string> {
  const drawingId = randomUUID();
  const revisionId = randomUUID();
  drawings += 1;
  const ref = `DWG-AAA1-${String(drawings).padStart(4, '0')}`;
  await run(
    `insert into record_number_issue
       (tenant_id, project_id, series, number, sequence_value, scheme_version)
     values ($1, $2, 'DWG', $3, $4, 0)`,
    [IDS.tenantA, IDS.projectA1, ref, drawings],
  );
  await fixture.asParty(IDS.contractor, async (tx) => {
    await tx.execute(sql`
      insert into drawings
        (id, tenant_id, project_id, owner_org_id, ref, title_en, discipline_code, drawing_type)
      values (${drawingId}, ${IDS.tenantA}, ${IDS.projectA1}, ${IDS.contractor}, ${ref},
        'Ground floor', 'ARC', 'shop_drawing')`);
    await tx.execute(sql`
      insert into drawing_revisions
        (id, tenant_id, project_id, drawing_id, owner_org_id, seq, code, reason_for_issue)
      values (${revisionId}, ${IDS.tenantA}, ${IDS.projectA1}, ${drawingId}, ${IDS.contractor}, 1,
        'P01', 'First issue')`);
    await tx.execute(sql`select pm_grants.grant_record_access(
      'drawing_revision', ${revisionId}::uuid, ${IDS.contractor}::uuid, 'originator')`);
  });
  const attachmentId = await storeDrawingFile(fixture.postgres.adminPool, {
    tenantId: IDS.tenantA,
    projectId: IDS.projectA1,
    userId: userOf('engineer'),
    orgId: IDS.contractor,
    revisionId,
  });
  await run(
    `update drawing_revisions set attachment_id = $2, file_sha256 =
       (select sha256 from grt_attachments where id = $2) where id = $1`,
    [revisionId, attachmentId],
  );
  if (container === 'shared') {
    await fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(sql`update drawing_revisions set container = 'shared' where id = ${revisionId}`),
    );
  }
  return attachmentId;
}

const offered = async (): Promise<string[]> => {
  const response = await call('manager', 'GET', '/transmittal-choices');
  expect(response.statusCode, response.body).toBe(200);
  return response.json<TransmittalChoices>().files.map((one) => one.attachmentId);
};
const makeList = async (who: Who, to: string): Promise<string> => {
  const response = await call(who, 'POST', '/distribution-lists', {
    body: {
      name: 'For information',
      docTypes: [],
      disciplines: [],
      purposeDefault: 'for_record',
      members: [{ participantId: participant(to), kind: 'cc' }],
    },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string }>().id;
};

describe('a transmittal sent by hand', () => {
  it('is issued at once, once per key, and reaches its recipient', async () => {
    const key = crypto.randomUUID();

    const first = await send('manager', manual(), key);
    const again = await send('manager', manual(), key);

    expect(first.statusCode, first.body).toBe(201);
    const made = first.json<TransmittalDetail>();
    expect(made).toMatchObject({
      origin: 'manual',
      state: 'issued',
      purpose: 'for_information',
      responseRequiredBy: '2030-01-31',
      items: [{ attachmentId: file }],
      recipients: [{ organisationId: IDS.consultant, kind: 'to', acknowledgedAt: null }],
    });
    expect(again.json<TransmittalDetail>().id).toBe(made.id);
    expect(await sentByHand('resident')).toBe(1);
    const { rows } = await run(
      `select action from audit_event where record_id = $1 and action like 'transmittal.%'`,
      [made.id],
    );
    expect(rows).toEqual([{ action: 'transmittal.issued' }]);
  });

  it('refuses a company that may not read what it lists, and releases nothing', async () => {
    // The second contractor holds nothing of the first one's submittal.
    const response = await send('manager', manual(OTHER_CONTRACTOR));

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'TRANSMITTAL_RECIPIENT_NOT_ENTITLED' });
    expect(await sentByHand('stranger')).toBe(0);
  });

  it.each([
    ['a file that does not exist', () => manual(IDS.consultant, crypto.randomUUID())],
    ['its own company', () => manual(IDS.contractor)],
    [
      'a correction of no transmittal of its own',
      () => ({
        ...manual(),
        correctsTransmittalId: crypto.randomUUID(),
      }),
    ],
  ])('refuses %s', async (_, body) => {
    const response = await send('manager', body());

    expect(response.statusCode, response.body).toBe(422);
  });

  it('refuses a file of a document the sender cannot read', async () => {
    // The second contractor was never given the submittal, and may send.
    const response = await send('stranger', manual(IDS.consultant));

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
  });

  it('refuses the whole when one of the files is not one', async () => {
    const body = {
      ...manual(),
      items: [{ attachmentId: file }, { attachmentId: crypto.randomUUID() }],
    };

    expect((await send('manager', body)).statusCode).toBe(422);
  });

  it('refuses an answer wanted by a day that has passed', async () => {
    const response = await send('manager', { ...manual(), responseRequiredBy: '2020-01-01' });

    expect(response.statusCode, response.body).toBe(422);
  });

  it('offers the sender whom to address and what it may send', async () => {
    const response = await call('manager', 'GET', '/transmittal-choices');

    expect(response.statusCode, response.body).toBe(200);
    const { addressees, files } = response.json<TransmittalChoices>();
    const body = manual();
    expect(addressees.map((a) => a.participantId)).toEqual(
      expect.arrayContaining(body.recipients.map((r) => r.participantId)),
    );
    expect(files.map((file) => file.attachmentId)).toContain(body.items[0]?.attachmentId);
    const none = await call('manager', 'GET', '/transmittal-choices?q=no-such-document');
    expect(none.json<TransmittalChoices>().files).toEqual([]);
  });

  it('offers no file of a submittal still in draft, nor of a drawing still in work', async () => {
    const draft = await create({ titleEn: 'Draft lobby stone' });
    const unsent = await addFile(draft, 'datasheet');
    const drawing = await drawingWithRevision('wip');
    const shared = await drawingWithRevision('shared');

    const files = await offered();

    expect(files).not.toContain(unsent);
    expect(files).not.toContain(drawing);
    expect(files).toContain(shared);
  });

  it.each(['engineer', 'developer'] as const)(
    'offers nothing to %s, who may not send',
    async (who) => {
      expect((await call(who, 'GET', '/transmittal-choices')).statusCode).toBe(403);
    },
  );

  it.each(['engineer', 'developer'] as const)(
    'is closed to the %s, who may not send',
    async (who) => {
      const response = await send(who, manual());

      expect(response.statusCode, response.body).toBe(403);
    },
  );

  it('is corrected by its sender alone, not by a company that received it', async () => {
    const sent = (await send('manager', manual())).json<TransmittalDetail>();
    // The consultant received it and may send the same file back.
    const back = manual(IDS.contractor);

    const refused = await send('resident', { ...back, correctsTransmittalId: sent.id });
    const allowed = await send('resident', back);

    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
    expect(allowed.statusCode, allowed.body).toBe(201);
  });
});

describe('a transmittal sent from a list', () => {
  it('takes the companies and the purpose of the list', async () => {
    const distributionListId = await makeList('manager', IDS.consultant);

    const response = await fromList('manager', {
      distributionListId,
      items: [{ attachmentId: file }],
    });

    expect(response.statusCode, response.body).toBe(201);
    expect(response.json()).toMatchObject({
      origin: 'from_list',
      purpose: 'for_record',
      responseRequiredBy: null,
      recipients: [{ organisationId: IDS.consultant, kind: 'cc' }],
    });
  });

  it('does not use a retired list', async () => {
    const distributionListId = await makeList('manager', IDS.consultant);
    const retired = await call(
      'manager',
      'POST',
      `/distribution-lists/${distributionListId}/retire`,
      {
        version: 1,
      },
    );
    expect(retired.statusCode, retired.body).toBe(204);

    const response = await fromList('manager', {
      distributionListId,
      items: [{ attachmentId: file }],
    });

    expect(response.statusCode, response.body).toBe(422);
  });

  it('does not use the list of another company', async () => {
    const distributionListId = await makeList('resident', IDS.contractor);

    const response = await fromList('manager', {
      distributionListId,
      items: [{ attachmentId: file }],
    });

    expect(response.statusCode, response.body).toBe(422);
  });
});

/** Last: it narrows the sender's role. */
describe('a sender limited to another discipline', () => {
  it('cannot send what is outside their limits', async () => {
    await run(
      `update project_member_roles set abac_conditions =
         '{"disciplines": ["MEP"], "locations": "all"}' where role_key = 'project_manager'`,
      [],
    );

    const response = await send('manager', manual());

    expect(response.statusCode, response.body).toBe(422);
    expect(await offered()).toEqual([]);
  });

  it('cannot borrow the wider limits of a role that may only view', async () => {
    await run(
      `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
       select tenant_id, project_member_id, 'site_engineer',
              '{"disciplines": "all", "locations": "all"}'
         from project_member_roles where role_key = 'project_manager' and project_member_id in
              (select id from project_members where user_id = $1)`,
      [userOf('manager')],
    );

    const response = await send('manager', manual());

    expect(response.statusCode, response.body).toBe(422);
    expect(await offered()).toEqual([]);
  });
});
