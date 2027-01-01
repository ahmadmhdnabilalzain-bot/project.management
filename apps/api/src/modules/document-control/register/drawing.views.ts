import type { DrawingRevision } from '@pm/contracts';
import type { RevisionAction } from './drawing-rules.js';
import { mayMove } from './drawing-rules.js';
import type { RevisionRow } from './drawing.repository.js';

const ACTIONS: readonly RevisionAction[] = ['share', 'withdraw-to-wip', 'publish', 'withdraw'];

const iso = (value: Date | null): string | null => value?.toISOString() ?? null;

export function toRevisionView(row: RevisionRow, callerOrgId: string): DrawingRevision {
  const own = row.ownerOrgId === callerOrgId;
  return {
    id: row.id,
    drawingId: row.drawingId,
    seq: row.seq,
    code: row.code,
    container: row.container,
    statusCode: row.statusCode,
    reasonForIssue: row.reasonForIssue,
    sheetNumber: row.sheetNumber,
    sheetRevision: row.sheetRevision,
    issuedAt: iso(row.issuedAt),
    publishedAt: iso(row.publishedAt),
    archivedAt: iso(row.archivedAt),
    archiveReason: row.archiveReason,
    supersededByRevisionId: row.supersededByRevisionId,
    rowVersion: row.version,
    actions: own ? ACTIONS.filter((action) => mayMove(action, row.container) !== undefined) : [],
  };
}
