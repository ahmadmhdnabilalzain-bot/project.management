import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export interface RevisionUnderApproval {
  readonly projectId: string;
  readonly drawingId: string;
  readonly revisionId: string;
}

/**
 * Whether a shop or as-built revision may be published: an approved submittal revision stands behind
 * it, with all its actions closed (design 02 §3.2 and §3.5). The submittals module answers it.
 */
export interface DrawingApproval {
  isApproved(tx: TenantTransaction, revision: RevisionUnderApproval): Promise<boolean>;
}

export const DRAWING_APPROVAL = Symbol('DrawingApproval');

/** Closed until a module can show an approval. */
export const closedDrawingApproval: DrawingApproval = {
  isApproved: () => Promise.resolve(false),
};
