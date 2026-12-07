import type { StructureNode } from '@pm/contracts';

/**
 * Who is acting and for which tenant. Passed explicitly to every service
 * method: there is no HTTP layer or auth yet, so nothing is read from ambient
 * state. The tenant id selects the row-level-security scope.
 */
export interface ActorContext {
  readonly tenantId: string;
  readonly actorUserId: string;
}

/** What a versioned write names: the record's project (from the URL) and the `rowVersion` the client read (from `If-Match`). */
export interface VersionPrecondition {
  readonly projectId: string;
  readonly expectedRowVersion: number;
}

export interface DesiredPlacement {
  newParentId: string | null;
  code: string;
  nameEn: string;
  nameAr: string | null;
  sortOrder: number;
}
export type Desired = (node: StructureNode) => DesiredPlacement;
