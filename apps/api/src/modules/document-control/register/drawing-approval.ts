import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export interface RevisionUnderApproval {
  readonly projectId: string;
  readonly drawingId: string;
  readonly revisionId: string;
}

/**
 * Whether a shop or as-built revision may be published: an approved submittal revision stands behind
 * it, with all its actions closed (design 02 §3.2 and §3.5). The submittals module answers it, and
 * may refuse with its own reason where an approval exists but does not cover this sheet.
 */
export interface DrawingApproval {
  isApproved(tx: TenantTransaction, revision: RevisionUnderApproval): Promise<boolean>;
}

export const DRAWING_APPROVAL = Symbol('DrawingApproval');

/** For running the register without the submittals module: nothing counts as approved. */
export const closedDrawingApproval: DrawingApproval = {
  isApproved: () => Promise.resolve(false),
};
