/** What the tests of issuing the handover package share: items, their reviews and the issue. */
import { createHash } from 'node:crypto';
import type { CloseoutItemDetail } from '@pm/contracts';
import { expect } from 'vitest';
import {
  BASE,
  call,
  cleanFile,
  ITEMS,
  ok,
  PROJECT,
  read,
  run,
  subcontractor,
  who,
} from './handover-session.js';

export const ISSUES = `${BASE}/handover-package-issues`;
export const OK = 200;
export const CREATED = 201;

export const digest = (id: string) => createHash('sha256').update(id).digest('hex');

export const participantOfSubcontractor = async (): Promise<string> => {
  const { rows } = await run<{ id: string }>(
    `select id from participants where project_id = $1 and organisation_id = $2`,
    [PROJECT, subcontractor],
  );
  return rows[0]?.id ?? '';
};

export const create = (titleEn: string, body: object = {}, provider = who.contractor) =>
  ok<CloseoutItemDetail>(CREATED, provider, 'POST', ITEMS, {
    body: {
      category: 'om_manual',
      titleEn,
      titleAr: null,
      systemLabel: null,
      disciplineCode: null,
      providerOrgId: provider.organisationId,
      namedOrgId: null,
      reviewerOrgId: null,
      dueOn: null,
      ...body,
    },
  });

/** Submits the item with one stored file, which the consultant then accepts. */
export async function accept(itemId: string, provider = who.contractor): Promise<string> {
  const fileId = await cleanFile(itemId, provider);
  await run(`update attachments set sha256 = $2 where id = $1`, [fileId, digest(fileId)]);
  await ok(CREATED, provider, 'POST', `${ITEMS}/${itemId}/rounds`, {
    body: { priceFreeDeclared: true, drawingRevisionIds: [], attachmentIds: [fileId] },
  });
  const { review } = await read(who.lead, itemId);
  if (review === null) throw new Error('No open review step for the consultant.');
  const decided = await call(
    who.lead,
    'POST',
    `${BASE}/workflow/steps/${review.stepId}/decisions`,
    { version: review.rowVersion, body: { outcome: 'approved' } },
  );
  expect(decided.statusCode, decided.body).toBe(OK);
  return fileId;
}

export const issue = (to: readonly string[], person = who.contractor, key?: string) =>
  call(person, 'POST', ISSUES, {
    body: { recipientParticipantIds: to },
    ...(key === undefined ? {} : { key }),
  });

export const countIssues = async (): Promise<number> => {
  const { rows } = await run<{ n: number }>(
    `select count(*)::int as n from handover_package_issues`,
  );
  return rows[0]?.n ?? 0;
};

/** Files of an item as `accept` leaves them, but returned by the consultant. */
export async function returned(itemId: string): Promise<string> {
  const fileId = await cleanFile(itemId, who.contractor);
  await run(`update attachments set sha256 = $2 where id = $1`, [fileId, digest(fileId)]);
  await ok(CREATED, who.contractor, 'POST', `${ITEMS}/${itemId}/rounds`, {
    body: { priceFreeDeclared: true, drawingRevisionIds: [], attachmentIds: [fileId] },
  });
  await decide(who.lead, 'review', itemId, 'revise_and_resubmit');
  return fileId;
}

export async function decide(
  person: typeof who.lead,
  step: 'review' | 'waiverDecision',
  itemId: string,
  outcome: string,
): Promise<void> {
  const open = (await read(person, itemId))[step];
  if (open === null) throw new Error(`No open ${step} step.`);
  await ok(OK, person, 'POST', `${BASE}/workflow/steps/${open.stepId}/decisions`, {
    version: open.rowVersion,
    body: { outcome, ...(outcome === 'revise_and_resubmit' ? { comment: 'Wrong model.' } : {}) },
  });
}

export const sentFiles = async (issueId: string): Promise<string[]> => {
  const { rows } = await run<{ document_version_id: string }>(
    `select document_version_id from handover_package_issue_items where issue_id = $1`,
    [issueId],
  );
  return rows.map((row) => row.document_version_id).sort();
};

export const toEmployer = () => ({ recipientParticipantIds: [who.director.participantId] });

export const limit = (disciplines: readonly string[] | 'all') =>
  run(
    `update project_member_roles set abac_conditions = $2
      where project_member_id = (select id from project_members where user_id = $1)`,
    [who.contractor.userId, JSON.stringify({ disciplines, locations: 'all' })],
  );
