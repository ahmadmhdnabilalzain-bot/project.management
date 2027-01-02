/**
 * What an issue of the package takes and refuses: which items count, which files go, who may send
 * and receive, and what happens while an item is being reopened.
 */
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { type HandoverPackageIssue, MAX_PACKAGE_ISSUE_FILES } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  cleanFile,
  fixture,
  ITEMS,
  ok,
  PROJECT,
  read,
  refused,
  run,
  TENANT,
  useHandoverProject,
  who,
} from './support/handover-session.js';
import {
  accept,
  countIssues,
  create,
  CREATED,
  decide,
  digest,
  issue,
  ISSUES,
  limit,
  OK,
  returned,
  sentFiles,
  toEmployer,
} from './support/package-issue.js';
import { seatsOn } from './support/seats.js';

useHandoverProject();

const FORBIDDEN = 403;
const REFUSED = 422;
const BOTH_ITEMS = 2;

describe('what an issue of the package takes and refuses', () => {
  let pump: { id: string };
  let fan: { id: string; ref: string };
  let pumpFile: string;
  let fanFile: string;

  it('goes to the project manager only beside the employer', async () => {
    pump = await create('Pump manual');
    fan = await create('Fan manual');
    pumpFile = await accept(pump.id);
    fanFile = await accept(fan.id);
    const organisationId = await seatsOn(run, TENANT).organisation('Site PMC');
    const pmc = randomUUID();
    await run(
      `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status)
       values ($1, $2, $3, $4, 'pmc', 'active')`,
      [pmc, TENANT, PROJECT, organisationId],
    );

    await refused(REFUSED, 'REFERENCE_INVALID', who.contractor, 'POST', ISSUES, {
      body: { recipientParticipantIds: [pmc] },
    });
    await ok(CREATED, who.contractor, 'POST', ISSUES, {
      body: { recipientParticipantIds: [who.director.participantId, pmc] },
    });
  });

  it('counts a waived item as closed, and does not wait for one that is not required', async () => {
    const keys = await create('Spare keys');
    await refused(REFUSED, 'PACKAGE_NOT_COMPLETE', who.contractor, 'POST', ISSUES, {
      body: toEmployer(),
    });
    await ok(CREATED, who.contractor, 'POST', `${ITEMS}/${keys.id}/waiver-requests`, {
      body: { reason: 'None are supplied.' },
    });
    await decide(who.director, 'waiverDecision', keys.id, 'approved');
    const extra = await create('Training video');
    const seen = await read(who.director, extra.id);
    await ok(OK, who.director, 'PATCH', `${ITEMS}/${extra.id}`, {
      version: seen.rowVersion,
      body: { required: false },
    });

    const issued = await ok<HandoverPackageIssue>(CREATED, who.contractor, 'POST', ISSUES, {
      body: toEmployer(),
    });

    expect(issued.itemCount).toBe(BOTH_ITEMS);
  });

  it('sends the files of the accepted round, not those returned before it', async () => {
    const valve = await create('Valve manual');
    const wrong = await returned(valve.id);
    const right = await accept(valve.id);

    const issued = await ok<HandoverPackageIssue>(CREATED, who.contractor, 'POST', ISSUES, {
      body: toEmployer(),
    });

    const files = await sentFiles(issued.id);
    expect(files).toContain(right);
    expect(files).not.toContain(wrong);
  });

  it('sends only the last accepted files of an item that was reopened', async () => {
    const hose = await create('Hose manual');
    const old = await accept(hose.id);
    await ok(CREATED, who.lead, 'POST', `${ITEMS}/${hose.id}/reopenings`, {
      body: { reason: 'The wrong model is described.' },
    });
    const current = await accept(hose.id);

    const issued = await ok<HandoverPackageIssue>(CREATED, who.contractor, 'POST', ISSUES, {
      body: toEmployer(),
    });

    const files = await sentFiles(issued.id);
    expect(files).toContain(current);
    expect(files).not.toContain(old);
  });

  it('refuses a sender limited to a discipline, even that of every named item', async () => {
    const duct = await create('Duct manual', { disciplineCode: 'ARC' });
    await accept(duct.id);
    await limit(['ARC']);

    const response = await issue([who.director.participantId]);
    await limit('all');

    expect(response.statusCode, response.body).toBe(FORBIDDEN);
    await ok(CREATED, who.contractor, 'POST', ISSUES, { body: toEmployer() });
  });

  it('refuses a file that is not of the item it was submitted under', async () => {
    const before = await countIssues();
    const stray = await cleanFile(randomUUID(), who.contractor);
    await run(`update attachments set sha256 = $2 where id = $1`, [stray, digest(stray)]);
    const { rows } = await run<{ id: string }>(
      `insert into closeout_item_round_file
         (id, tenant_id, project_id, round_id, attachment_id, name)
       select gen_random_uuid(), tenant_id, project_id, round_id, $2, 'stray.pdf'
         from closeout_item_round_file where attachment_id = $1
       returning id`,
      [fanFile, stray],
    );

    await refused(REFUSED, 'REFERENCE_INVALID', who.contractor, 'POST', ISSUES, {
      body: toEmployer(),
    });

    await run(`delete from closeout_item_round_file where id = $1`, [rows[0]?.id]);
    expect(await countIssues()).toBe(before);
  });

  it('refuses a file with no stored hash, naming the item to submit again', async () => {
    await run(`update attachments set sha256 = null where id = $1`, [fanFile]);

    const response = await issue([who.director.participantId]);
    await run(`update attachments set sha256 = $2 where id = $1`, [fanFile, digest(fanFile)]);

    expect(response.statusCode, response.body).toBe(REFUSED);
    expect(response.json<{ detail: string }>().detail).toContain(fan.ref);
  });

  it('waits for a reopening that is under way, and then sends nothing', async () => {
    const before = await countIssues();
    const other = await fixture.adminPool.connect();
    try {
      await other.query('begin');
      await other.query(`update closeout_item set status = 'reopened' where id = $1`, [fan.id]);
      const pending = issue([who.director.participantId]);
      const waited = await Promise.race([pending.then(() => false), delay(1_000).then(() => true)]);
      await other.query('commit');
      const response = await pending;

      expect(waited).toBe(true);
      expect(response.json(), response.body).toMatchObject({ code: 'PACKAGE_NOT_COMPLETE' });
      expect(await countIssues()).toBe(before);
    } finally {
      other.release();
    }
    await accept(fan.id);
  });

  it('refuses more files than one transmittal lists', async () => {
    const before = await countIssues();
    await run(
      `with added as (
         insert into attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
           original_filename, declared_content_type, size_bytes, status, storage_key, sha256)
         select gen_random_uuid(), tenant_id, project_id, record_type, record_id, uploaded_by,
           original_filename, declared_content_type, size_bytes, status,
           storage_key || '-' || n, sha256
           from attachments, generate_series(1, $2::int) as n where id = $1
         returning id)
       insert into closeout_item_round_file (id, tenant_id, project_id, round_id, attachment_id, name)
       select gen_random_uuid(), f.tenant_id, f.project_id, f.round_id, added.id, 'more.pdf'
         from closeout_item_round_file f, added where f.attachment_id = $1`,
      [pumpFile, MAX_PACKAGE_ISSUE_FILES],
    );

    await refused(REFUSED, 'PACKAGE_TOO_LARGE', who.contractor, 'POST', ISSUES, {
      body: toEmployer(),
    });

    expect(await countIssues()).toBe(before);
  });
});
