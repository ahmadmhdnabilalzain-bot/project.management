/**
 * Issuing the handover package by transmittal (design 4.5, AC-HO-22), through real sessions: who
 * may issue, to whom, when, what each recipient then reads and what is kept.
 */
import { randomUUID } from 'node:crypto';
import {
  type HandoverPackageIssue,
  type HandoverPackageIssueList,
  type TransmittalDetail,
} from '@pm/contracts';
import type { CloseoutItemDetail } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  BASE,
  call,
  ok,
  refused,
  run,
  useHandoverProject,
  who,
} from './support/handover-session.js';
import {
  accept,
  countIssues,
  create,
  CREATED,
  digest,
  issue,
  ISSUES,
  OK,
  participantOfSubcontractor,
} from './support/package-issue.js';

useHandoverProject();

const FORBIDDEN = 403;
const NOT_FOUND = 404;
const REFUSED = 422;
const BOTH_ITEMS = 2;

let pump: CloseoutItemDetail;
let fan: CloseoutItemDetail;
let pumpFile: string;
let fanFile: string;
let first: HandoverPackageIssue;

describe('issuing the handover package', () => {
  it('is refused while a required item is not accepted, naming how many', async () => {
    pump = await create('Pump manual');
    fan = await create('Fan manual');
    pumpFile = await accept(pump.id);

    const response = await issue([who.director.participantId]);

    expect(response.statusCode, response.body).toBe(REFUSED);
    expect(response.json()).toMatchObject({
      code: 'PACKAGE_NOT_COMPLETE',
      params: { openCount: 1 },
    });
    expect(await countIssues()).toBe(0);
  });

  it('is refused to everyone but the main contractor who may send a transmittal', async () => {
    fanFile = await accept(fan.id);
    const to = [who.director.participantId];
    const parties = [who.director, who.representative, who.lead, who.surveyor, who.rival];
    const answers = await Promise.all(parties.map((person) => issue(to, person)));

    expect(answers.map((answer) => answer.statusCode)).toEqual(parties.map(() => FORBIDDEN));
    expect((await issue(to, who.stranger)).statusCode).toBe(NOT_FOUND);
    expect(await countIssues()).toBe(0);
  });

  it('goes only to companies that sign in on the employer side, the employer among them', async () => {
    const wrong = [
      [who.lead.participantId],
      [who.rival.participantId],
      [who.contractor.participantId],
      [await participantOfSubcontractor()],
      [who.director.participantId, who.lead.participantId],
      [randomUUID()],
    ];
    await Promise.all(
      wrong.map((to) =>
        refused(REFUSED, 'REFERENCE_INVALID', who.contractor, 'POST', ISSUES, {
          body: { recipientParticipantIds: to },
        }),
      ),
    );
    expect(await countIssues()).toBe(0);
  });

  it('sends the accepted files for record and keeps what was sent', async () => {
    const key = randomUUID();
    const response = await issue([who.director.participantId], who.contractor, key);
    expect(response.statusCode, response.body).toBe(CREATED);
    first = response.json<HandoverPackageIssue>();

    expect(first.ref.startsWith('HPK-')).toBe(true);
    expect(first.itemCount).toBe(BOTH_ITEMS);
    expect(first.supersedesIssueId).toBeNull();
    const lines = [`${pump.ref}:1:${digest(pumpFile)}`, `${fan.ref}:1:${digest(fanFile)}`];
    expect(first.manifestSha256).toBe(digest(lines.sort().join('\n')));

    const replayed = await issue([who.director.participantId], who.contractor, key);
    expect(replayed.statusCode, replayed.body).toBe(CREATED);
    expect(replayed.json<HandoverPackageIssue>().id).toBe(first.id);
    expect(await countIssues()).toBe(1);

    const items = await run<{ item_id: string; round_no: number; document_version_id: string }>(
      `select item_id, round_no, document_version_id from handover_package_issue_items
        where issue_id = $1`,
      [first.id],
    );
    expect(items.rows.map((row) => row.document_version_id).sort()).toEqual(
      [pumpFile, fanFile].sort(),
    );
    const audit = await run(
      `select 1 from audit_event where action = 'handover.package_issued' and record_id = $1`,
      [first.id],
    );
    expect(audit.rowCount).toBe(1);
  });

  it('gives the recipient the transmittal with each file named, and nobody else', async () => {
    const url = `${BASE}/transmittals/${first.transmittalId}`;
    const detail = await ok<TransmittalDetail>(OK, who.director, 'GET', url);

    expect(detail.purpose).toBe('for_record');
    expect(detail.items.map((item) => item.fileName)).toEqual(['manual.pdf', 'manual.pdf']);
    expect(detail.items.map((item) => item.fileSha256).sort()).toEqual(
      [digest(pumpFile), digest(fanFile)].sort(),
    );
    expect((await call(who.rival, 'GET', url)).statusCode).toBe(NOT_FOUND);
    expect((await call(who.lead, 'GET', url)).statusCode).toBe(NOT_FOUND);
  });

  it('supersedes the issue before it, and every participant reads the list', async () => {
    const second = await ok<HandoverPackageIssue>(CREATED, who.contractor, 'POST', ISSUES, {
      body: { recipientParticipantIds: [who.director.participantId] },
    });
    expect(second.supersedesIssueId).toBe(first.id);
    expect(second.ref).not.toBe(first.ref);

    const parties = [who.contractor, who.director, who.lead, who.rival, who.representative];
    const lists = await Promise.all(
      parties.map((person) => ok<HandoverPackageIssueList>(OK, person, 'GET', ISSUES)),
    );
    const newestFirst = [second.id, first.id];
    expect(lists.map((list) => list.data.map((entry) => entry.id))).toEqual(
      parties.map(() => newestFirst),
    );
    // A quantity surveyor's role does not read close-out.
    expect((await call(who.surveyor, 'GET', ISSUES)).statusCode).toBe(FORBIDDEN);
    expect((await call(who.stranger, 'GET', ISSUES)).statusCode).toBe(NOT_FOUND);
  });

  it('sends nothing once one of the files is no longer clean', async () => {
    const before = await countIssues();
    await run(`update attachments set status = 'infected' where id = $1`, [pumpFile]);

    await refused(REFUSED, 'REFERENCE_INVALID', who.contractor, 'POST', ISSUES, {
      body: { recipientParticipantIds: [who.director.participantId] },
    });

    expect(await countIssues()).toBe(before);
  });

  it('keeps an issue and its files as they are, in the database', async () => {
    const statements = [
      `update handover_package_issues set item_count = 1`,
      `delete from handover_package_issue_items`,
    ];
    await Promise.all(
      statements.map((statement) =>
        expect(run(statement)).rejects.toThrow('a package issue is not changed'),
      ),
    );
  });
});
