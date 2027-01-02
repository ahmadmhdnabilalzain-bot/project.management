/** A drawing of the register as the evidence of an item, through real sessions. */
import type { CloseoutItemDetail } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { RecordFileLinks } from '../src/modules/attachments/record-file-links.js';
import { DrawingService } from '../src/modules/document-control/register/drawing.service.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { RecordGrantService } from '../src/platform/grants/record-grant.service.js';
import { NumberingService } from '../src/platform/numbering/numbering.service.js';
import { InMemoryObjectStorage } from '../src/platform/storage/index.js';
import { createCapturingLogger } from './support/capturing-logger.js';
import { storeDrawingFile } from './support/drawing-files.js';
import {
  call,
  fixture,
  ITEMS,
  ok,
  PROJECT,
  run,
  TENANT,
  useHandoverProject,
  who,
} from './support/handover-session.js';
import { seatsOn } from './support/seats.js';

useHandoverProject();

const join = async (partyType: string, name: string): Promise<string> => {
  const organisationId = await seatsOn(run, TENANT).organisation(name);
  await run(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status)
     values ($1, $2, $3, $4, $5, 'active')`,
    [randomUUID(), TENANT, PROJECT, organisationId, partyType],
  );
  return organisationId;
};

const add = (person: Parameters<typeof call>[0], body: object) =>
  ok<CloseoutItemDetail>(201, person, 'POST', ITEMS, {
    body: {
      category: 'as_built_drawing',
      titleEn: 'Drawings',
      providerOrgId: who.contractor.organisationId,
      ...body,
    },
  });

/** A published revision of the real register, given to the companies named. */
async function drawingOf(disciplineCode: string, recipientOrgIds: string[]): Promise<string> {
  const drawings = new DrawingService(
    fixture.createAppDatabase(2),
    new NumberingService(createCapturingLogger().logger),
    new RecordGrantService(new AuditWriter()),
    new AuditWriter(),
    new RecordFileLinks(new InMemoryObjectStorage(), 60),
    // The submittal behind an as-built drawing is the register's own rule, tested there.
    { isApproved: () => Promise.resolve(true) },
  );
  const caller = {
    tenantId: TENANT,
    projectId: PROJECT,
    userId: who.contractor.userId,
    orgId: who.contractor.organisationId,
  };
  const drawing = await drawings.create(caller, {
    titleEn: 'As-built plan',
    disciplineCode,
    drawingType: 'as_built',
  });
  const revision = await drawings.createRevision(caller, drawing.id, {
    reasonForIssue: 'Issue',
  });
  await storeDrawingFile(fixture.adminPool, { ...caller, revisionId: revision.id });
  const shared = await drawings.move(
    caller,
    drawing.id,
    revision.id,
    'share',
    revision.rowVersion,
    { recipientOrgIds },
  );
  await drawings.move(caller, drawing.id, revision.id, 'publish', shared.rowVersion, {});
  return revision.id;
}

const submitted = (itemId: string, drawingRevisionId: string) =>
  call(who.contractor, 'POST', `${ITEMS}/${itemId}/rounds`, {
    body: {
      attachmentIds: [],
      drawingRevisionIds: [drawingRevisionId],
      priceFreeDeclared: true,
    },
  });

describe('an as-built drawing named as evidence', () => {
  it('counts when the reviewer can open it, and not otherwise', async () => {
    const item = await add(who.contractor, {});
    const drawing = await drawingOf('ARC', [who.lead.organisationId]);
    // Appointed after the drawing was published, so the register gave it no copy.
    const late = await join('supervision_consultant', 'Late Consultant');
    const other = await add(who.lead, { reviewerOrgId: late });

    const refusedOne = await submitted(other.id, drawing);
    const taken = await submitted(item.id, drawing);
    expect(refusedOne.json<{ code: string }>().code, refusedOne.body).toBe(
      'CLOSEOUT_AS_BUILT_REQUIRED',
    );
    expect(taken.statusCode, taken.body).toBe(201);
    expect(taken.json<CloseoutItemDetail>().rounds[0]?.files).toMatchObject([
      { drawingRevisionId: drawing },
    ]);
  });
});

describe('an as-built item of a discipline', () => {
  it('is not satisfied by a drawing of another discipline', async () => {
    const services = await add(who.lead, { disciplineCode: 'MEP' });
    const drawing = await drawingOf('ARC', [who.lead.organisationId]);

    const response = await submitted(services.id, drawing);

    expect(response.json(), response.body).toMatchObject({ code: 'CLOSEOUT_AS_BUILT_REQUIRED' });
  });
});
