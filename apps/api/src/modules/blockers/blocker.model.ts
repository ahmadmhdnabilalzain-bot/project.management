import type {
  BLOCKER_IMPACT_LEVELS,
  BLOCKER_REASON_CATEGORIES,
  BLOCKER_SOURCE_KINDS,
  BLOCKER_STATUSES,
  BlockerCauseClass,
  BlockerSourceType,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';

export type BlockerReason = (typeof BLOCKER_REASON_CATEGORIES)[number];
export type BlockerImpact = (typeof BLOCKER_IMPACT_LEVELS)[number];
export type BlockerStatus = (typeof BLOCKER_STATUSES)[number];
export type BlockerSourceKind = (typeof BLOCKER_SOURCE_KINDS)[number];

/** Who is asking, and on which project. The principal comes from the server's session only. */
export interface BlockerViewer {
  readonly principal: Principal;
  readonly projectId: string;
}

export interface BlockerSource {
  readonly kind: BlockerSourceKind;
  readonly refType?: BlockerSourceType | undefined;
  readonly refId?: string | undefined;
}

/** What another module is told of an open blocker on a piece of work. */
export interface OpenBlocker {
  readonly id: string;
  readonly ref: string;
  readonly wbsNodeId: string;
  readonly titleEn: string | null;
  readonly titleAr: string | null;
}

export interface RaiseBlocker {
  readonly blockedOrgId: string;
  /** Absent: the responsibility matrix suggests it from `tradeId` or the activity. */
  readonly blockingOrgId?: string | undefined;
  /** Routes the raise through the matrix. Not kept on the blocker. */
  readonly tradeId?: string | undefined;
  readonly reasonCategory: BlockerReason;
  readonly titleEn?: string | undefined;
  readonly titleAr?: string | undefined;
  readonly description?: string | undefined;
  readonly lang?: 'en' | 'ar' | undefined;
  readonly locationId?: string | undefined;
  readonly wbsNodeId?: string | undefined;
  /** A role's discipline code. A source record with one decides it. */
  readonly discipline?: string | undefined;
  /** A calendar date in Asia/Dubai, `YYYY-MM-DD`. */
  readonly neededBy: string;
  readonly impactLevel: BlockerImpact;
  readonly crewIdleCount?: number | undefined;
  readonly estimatedDelayDays?: number | undefined;
  readonly hasCost?: boolean | undefined;
  readonly source: BlockerSource;
  /** The offline replay id. A repeat returns the record it made. */
  readonly clientId?: string | undefined;
}

export interface RaisedBlocker {
  readonly blockerId: string;
  readonly ref: string;
  readonly created: boolean;
  /** Present when the matrix chose the holder of a new blocker. Absent on a repeat. */
  readonly routing?: MatrixRouting | undefined;
}

export interface MatrixRouting {
  readonly source: 'matrix';
  readonly rowId: string;
}

export type BlockerRouting = MatrixRouting | { readonly source: 'manual' };

export interface Blocker {
  readonly id: string;
  readonly projectId: string;
  readonly ref: string;
  readonly ownerOrgId: string;
  readonly blockedOrgId: string;
  readonly blockingOrgId: string;
  readonly proxyOrgId: string | null;
  readonly reasonCategory: BlockerReason;
  readonly causeClass: BlockerCauseClass;
  readonly causeAuthorityKind: string | null;
  readonly titleEn: string | null;
  readonly titleAr: string | null;
  readonly description: string | null;
  readonly lang: string | null;
  readonly locationId: string | null;
  readonly wbsNodeId: string | null;
  readonly discipline: string | null;
  readonly impactLevel: BlockerImpact;
  readonly crewIdleCount: number | null;
  readonly estimatedDelayDays: number | null;
  readonly neededBy: string;
  readonly expectedClearDate: string | null;
  readonly status: BlockerStatus;
  readonly acknowledgedAt: Date | null;
  readonly resolvedAt: Date | null;
  readonly closedAt: Date | null;
  readonly escalationLevel: number;
  readonly hasCost: boolean;
  readonly sourceKind: BlockerSourceKind;
  readonly sourceRefType: BlockerSourceType | null;
  readonly sourceRefId: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly rowVersion: number;
}
