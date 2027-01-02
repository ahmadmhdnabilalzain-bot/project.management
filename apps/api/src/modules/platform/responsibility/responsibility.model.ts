import type { Principal } from '@pm/policy';
import type { RESPONSIBILITY_KINDS } from '../../../platform/database/schema/index.js';

export type ResponsibilityKind = (typeof RESPONSIBILITY_KINDS)[number];
export type ResponsibilityStatus = 'active' | 'retired';

/** Who is asking, and on which project. The principal comes from the server's session only. */
export interface ResponsibilityViewer {
  readonly principal: Principal;
  readonly projectId: string;
}

export interface ResponsibilityRow {
  readonly id: string;
  readonly projectId: string;
  readonly kind: ResponsibilityKind;
  readonly tradeId: string | null;
  readonly wbsNodeId: string | null;
  readonly lbsNodeId: string | null;
  readonly responsibleParticipantId: string;
  readonly responsibleOrgId: string;
  readonly note: string | null;
  readonly status: ResponsibilityStatus;
  readonly retiredReason: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly rowVersion: number;
}

export interface NewResponsibility {
  readonly kind: ResponsibilityKind;
  readonly tradeId?: string | undefined;
  readonly wbsNodeId?: string | undefined;
  readonly lbsNodeId?: string | undefined;
  readonly responsibleParticipantId: string;
  readonly note?: string | undefined;
}

export interface ResponsibilityChange {
  readonly responsibleParticipantId?: string | undefined;
  /** `null` clears the note. */
  readonly note?: string | null | undefined;
}

/** What the matrix is asked: who answers for this trade or activity, at this place. */
export interface ResolveQuery {
  readonly kind: ResponsibilityKind;
  readonly tradeId?: string | undefined;
  /** An activity or a work package: rows of the packages above it answer. */
  readonly wbsNodeId?: string | undefined;
  readonly lbsNodeId?: string | undefined;
}
