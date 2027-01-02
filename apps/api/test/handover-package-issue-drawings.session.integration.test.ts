/**
 * As-built drawings in an issue of the package: a drawing of the register goes only to a company
 * that was given it, and is listed as the revision it is.
 */
import { randomUUID } from 'node:crypto';
import type { CloseoutItemDetail, HandoverPackageIssue, TransmittalDetail } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { seatsOn } from './support/seats.js';
import { publishedAsBuilt } from './support/as-built-drawing.js';
import {
  BASE,
  call,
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

useHandoverProject();

const ISSUES = `${BASE}/handover-package-issues`;
const OK = 200;
const CREATED = 201;
const REFUSED = 422;

/** An as-built item whose accepted evidence is one drawing, given to the companies named. */
async function acceptedDrawing(recipientOrgIds: string[]): Promise<string> {
  const drawing = await publishedAsBuilt('ARC', recipientOrgIds);
  const item = await ok<CloseoutItemDetail>(CREATED, who.contractor, 'POST', ITEMS, {
    body: {
      category: 'as_built_drawing',
      titleEn: 'Drawings',
      providerOrgId: who.contractor.organisationId,
    },
  });
  await ok(CREATED, who.contractor, 'POST', `${ITEMS}/${item.id}/rounds`, {
    body: { attachmentIds: [], drawingRevisionIds: [drawing], priceFreeDeclared: true },
  });
  const { review } = await read(who.lead, item.id);
  if (review === null) throw new Error('No open review step for the consultant.');
  await ok(OK, who.lead, 'POST', `${BASE}/workflow/steps/${review.stepId}/decisions`, {
    version: review.rowVersion,
    body: { outcome: 'approved' },
  });
  return drawing;
}

const body = (...also: string[]) => ({
  recipientParticipantIds: [who.director.participantId, ...also],
});

/** A project manager company of the employer, appointed now. */
async function appointProjectManager(): Promise<string> {
  const organisationId = await seatsOn(run, TENANT).organisation('Late PMC');
  const participantId = randomUUID();
  await run(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status)
     values ($1, $2, $3, $4, 'pmc', 'active')`,
    [participantId, TENANT, PROJECT, organisationId],
  );
  return participantId;
}

describe('a drawing in an issue of the package', () => {
  it('goes to an employer that was given it, and is listed as its revision', async () => {
    const drawing = await acceptedDrawing([who.lead.organisationId, who.director.organisationId]);

    const issue = await ok<HandoverPackageIssue>(CREATED, who.contractor, 'POST', ISSUES, {
      body: body(),
    });

    const url = `${BASE}/transmittals/${issue.transmittalId}`;
    const detail = await ok<TransmittalDetail>(OK, who.director, 'GET', url);
    expect(detail.items).toHaveLength(1);
    expect(detail.items[0]?.fileName).not.toBeNull();
    const { rows } = await run(
      `select i.record_type, i.record_id, i.revision_ref, r.code
         from transmittal_items i join drawing_revisions r on r.id = i.record_id
        where i.transmittal_id = $1`,
      [issue.transmittalId],
    );
    const { code } = rows[0] as { code: string };
    // The revision of the register, not the round of the item.
    expect(code).not.toBe('1');
    expect(rows).toEqual([
      { record_type: 'drawing_revision', record_id: drawing, revision_ref: code, code },
    ]);
    // Printed with the drawing's own number and title: the item's would make its sheets read alike.
    const sheet = await run<{ items: { title: string; revision: string }[] }>(
      `select content->'data'->'items' as items from grt_document_render_snapshots
        where record_id = $1`,
      [issue.transmittalId],
    );
    expect(sheet.rows[0]?.items).toMatchObject([{ title: 'As-built plan', revision: code }]);
  });

  it('refuses the whole issue when one recipient was never given it', async () => {
    // Appointed after the drawing was published, so the register gave it no copy.
    const late = await appointProjectManager();
    const before = await run(`select 1 from handover_package_issues`);

    await refused(REFUSED, 'TRANSMITTAL_RECIPIENT_NOT_ENTITLED', who.contractor, 'POST', ISSUES, {
      body: body(late),
    });

    const after = await run(`select 1 from handover_package_issues`);
    expect(after.rowCount).toBe(before.rowCount);
    expect((await call(who.director, 'GET', ISSUES)).statusCode).toBe(OK);
  });
});
