/** A published as-built revision of the real drawing register, for close-out evidence. */
import { RecordFileLinks } from '../../src/modules/attachments/record-file-links.js';
import { DrawingService } from '../../src/modules/document-control/register/drawing.service.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { RecordGrantService } from '../../src/platform/grants/record-grant.service.js';
import { NumberingService } from '../../src/platform/numbering/numbering.service.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { createCapturingLogger } from './capturing-logger.js';
import { storeDrawingFile } from './drawing-files.js';
import { fixture, PROJECT, TENANT, who } from './handover-session.js';

/** A published revision of the real register, given to the companies named. */
export async function publishedAsBuilt(
  disciplineCode: string,
  recipientOrgIds: string[],
): Promise<string> {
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
