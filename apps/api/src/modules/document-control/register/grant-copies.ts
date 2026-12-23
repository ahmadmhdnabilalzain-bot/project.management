import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type {
  GrantActor,
  RecordGrantService,
} from '../../../platform/grants/record-grant.service.js';
import * as repository from './drawing.repository.js';
import { DRAWING_REVISION_RECORD_TYPE } from './drawings.schema.js';

export interface CopyWriters {
  readonly grants: RecordGrantService;
  readonly audit: AuditWriter;
}

/**
 * Gives a published revision to each company that does not hold it, with one audit entry naming
 * them; nothing is written when all hold it. The transaction is scoped to the originating company.
 * The caller has checked that the revision is the published one and its file is clean.
 */
export async function grantCopies(
  tx: TenantTransaction,
  { grants, audit }: CopyWriters,
  actor: GrantActor | 'system',
  revision: { readonly id: string; readonly drawingId: string },
  orgIds: readonly string[],
): Promise<void> {
  const held = await repository.holders(tx, DRAWING_REVISION_RECORD_TYPE, revision.id);
  const added = [...new Set(orgIds)].filter((id) => !held.includes(id));
  if (added.length === 0) return;
  for (const orgId of added) {
    await grants.grant(tx, actor, {
      recordType: DRAWING_REVISION_RECORD_TYPE,
      recordId: revision.id,
      orgId,
      grantRole: 'copy',
    });
  }
  await audit.record(tx, {
    ...(actor === 'system'
      ? { actorType: 'system' as const }
      : { actorType: 'user' as const, actorId: actor.userId }),
    action: 'drawing_revision.issued',
    recordType: DRAWING_REVISION_RECORD_TYPE,
    recordId: revision.id,
    after: { drawingId: revision.drawingId, orgIds: added.join(',') },
  });
}
