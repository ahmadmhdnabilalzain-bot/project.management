/**
 * Two main contractors on one project: each issues its own package, of the items its own company
 * provides, and neither's issue replaces the other's.
 */
import type {
  HandoverPackageIssue,
  HandoverPackageIssueList,
  TransmittalDetail,
} from '@pm/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  BASE,
  call,
  ITEMS,
  ok,
  read,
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
  sentFiles,
  toEmployer,
} from './support/package-issue.js';

useHandoverProject();

const REFUSED = 422;
const INVALID = 400;
const NOT_FOUND = 404;

let ironbarkFile: string;
let rivalFile: string;
let ironbarkItem: { id: string };
let rivalItem: { id: string; ref: string };

const send = (by = who.contractor) =>
  ok<HandoverPackageIssue>(CREATED, by, 'POST', ISSUES, { body: toEmployer() });

beforeAll(async () => {
  await run(`update organisations set party_types = '{main_contractor}' where id = $1`, [
    who.rival.organisationId,
  ]);
  await run(`update participants set party_type = 'main_contractor' where id = $1`, [
    who.rival.participantId,
  ]);
});

describe('the handover package of two main contractors', () => {
  let first: HandoverPackageIssue;
  let theirs: HandoverPackageIssue;

  it('refuses a contractor that provides no item, whatever the other has accepted', async () => {
    ironbarkItem = await create('Pump manual');
    ironbarkFile = await accept(ironbarkItem.id);

    await refused(REFUSED, 'PACKAGE_NOT_COMPLETE', who.rival, 'POST', ISSUES, {
      body: toEmployer(),
    });
    expect(await countIssues()).toBe(0);
  });

  it('does not wait for the other contractor’s open item, and sends none of it', async () => {
    rivalItem = await create('Lift manual', {}, who.rival);

    first = await send();

    expect(await sentFiles(first.id)).toEqual([ironbarkFile]);
    expect(first.itemCount).toBe(1);
    expect(first.issuedByName).toBe('Ironbark');
    expect(first.manifestSha256).toBe(
      digest(`${(await read(who.director, ironbarkItem.id)).ref}:1:${digest(ironbarkFile)}`),
    );
    const answer = await issue([who.director.participantId], who.rival);
    expect(answer.json()).toMatchObject({ params: { openCount: 1 } });
  });

  it('takes no list of items from the caller', async () => {
    await refused(INVALID, 'VALIDATION_FAILED', who.rival, 'POST', ISSUES, {
      body: { ...toEmployer(), itemIds: [ironbarkItem.id] },
    });
  });

  it('gives the second contractor its own issue, which replaces nothing', async () => {
    rivalFile = await accept(rivalItem.id, who.rival);

    theirs = await send(who.rival);

    expect(theirs.supersedesIssueId).toBeNull();
    expect(theirs.issuedByName).toBe('Rival');
    expect(await sentFiles(theirs.id)).toEqual([rivalFile]);
  });

  it('replaces only the sender’s own earlier issue, at each re-issue', async () => {
    const again = await send();
    const theirsAgain = await send(who.rival);

    expect(again.supersedesIssueId).toBe(first.id);
    expect(theirsAgain.supersedesIssueId).toBe(theirs.id);
    expect(await sentFiles(again.id)).toEqual([ironbarkFile]);
    expect(await sentFiles(theirsAgain.id)).toEqual([rivalFile]);
  });

  it('shows the employer the issues side by side, each with its company', async () => {
    const list = await ok<HandoverPackageIssueList>(OK, who.director, 'GET', ISSUES);

    expect(list.data.map((entry) => entry.issuedByName)).toEqual([
      'Rival',
      'Ironbark',
      'Rival',
      'Ironbark',
    ]);
  });

  it('gives neither contractor the other’s transmittal', async () => {
    const url = (id: string) => `${BASE}/transmittals/${id}`;

    expect((await call(who.rival, 'GET', url(first.transmittalId))).statusCode).toBe(NOT_FOUND);
    expect((await call(who.contractor, 'GET', url(theirs.transmittalId))).statusCode).toBe(
      NOT_FOUND,
    );
    await ok<TransmittalDetail>(OK, who.director, 'GET', url(theirs.transmittalId));
  });

  it('refuses in the database a replacement of another company’s issue', async () => {
    const insert = run(
      `insert into handover_package_issues (id, tenant_id, project_id, ref, seq, transmittal_id,
         item_count, manifest_sha256, supersedes_issue_id, issued_by, issued_org_id, issued_at)
       select gen_random_uuid(), tenant_id, project_id, 'HPK-X', 999, transmittal_id,
              item_count, manifest_sha256, $1, issued_by, $2, now()
         from handover_package_issues where id = $1`,
      [first.id, who.rival.organisationId],
    );

    await expect(insert).rejects.toThrow(/handover_package_issue_supersedes_fk/);
  });

  it('lets a contractor issue while the other reopened item is open', async () => {
    await ok(CREATED, who.lead, 'POST', `${ITEMS}/${rivalItem.id}/reopenings`, {
      body: { reason: 'The wrong model is described.' },
    });

    await send();
    await refused(REFUSED, 'PACKAGE_NOT_COMPLETE', who.rival, 'POST', ISSUES, {
      body: toEmployer(),
    });
  });
});
