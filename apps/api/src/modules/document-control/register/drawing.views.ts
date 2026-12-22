import type { Container, RevisionAction } from './drawing-rules.js';
import { mayMove } from './drawing-rules.js';
import type { RevisionRow } from './drawing.repository.js';

/** What the register answers with. `actions` says what the state allows this company to do. */
export interface DrawingView {
  readonly id: string;
  readonly ref: string;
  readonly titleEn: string | null;
  readonly titleAr: string | null;
  readonly disciplineCode: string;
  readonly drawingType: string;
  readonly phase: string | null;
  readonly locationNodeId: string | null;
  readonly originatorOrgId: string;
  readonly originatorName: string;
  readonly status: string;
  readonly currentRevision: {
    readonly id: string;
    readonly code: string;
    readonly statusCode: string | null;
    readonly publishedAt: string | null;
  } | null;
  readonly rowVersion: number;
  readonly updatedAt: string;
  readonly actions: readonly string[];
}

export interface RevisionView {
  readonly id: string;
  readonly drawingId: string;
  readonly seq: number;
  readonly code: string;
  readonly container: Container;
  readonly statusCode: string | null;
  readonly reasonForIssue: string;
  readonly issuedAt: string | null;
  readonly publishedAt: string | null;
  readonly archivedAt: string | null;
  readonly archiveReason: string | null;
  readonly supersededByRevisionId: string | null;
  readonly rowVersion: number;
  readonly actions: readonly string[];
}

const ACTIONS: readonly RevisionAction[] = ['share', 'withdraw-to-wip', 'publish', 'withdraw'];

const iso = (value: Date | null): string | null => value?.toISOString() ?? null;

export function toRevisionView(row: RevisionRow, callerOrgId: string): RevisionView {
  const own = row.ownerOrgId === callerOrgId;
  return {
    id: row.id,
    drawingId: row.drawingId,
    seq: row.seq,
    code: row.code,
    container: row.container,
    statusCode: row.statusCode,
    reasonForIssue: row.reasonForIssue,
    issuedAt: iso(row.issuedAt),
    publishedAt: iso(row.publishedAt),
    archivedAt: iso(row.archivedAt),
    archiveReason: row.archiveReason,
    supersededByRevisionId: row.supersededByRevisionId,
    rowVersion: row.version,
    actions: own ? ACTIONS.filter((action) => mayMove(action, row.container) !== undefined) : [],
  };
}
