/**
 * Who may do what with a report, and from which state. The commands enforce these and the screen is
 * offered them, so the two cannot drift apart.
 */
import type { NcrStatus } from '@pm/contracts';
import type { Permission } from '@pm/policy';

/** Which company of the report acts. */
export type NcrSide = 'issuer' | 'reviewer' | 'responder';

export interface NcrRule {
  readonly side: NcrSide;
  readonly permission: Permission;
  readonly from: readonly NcrStatus[];
}

export const NCR_RULES = {
  edit: { side: 'issuer', permission: 'ncr:edit', from: ['draft'] },
  issue: { side: 'reviewer', permission: 'ncr:issue', from: ['draft'] },
  void: { side: 'reviewer', permission: 'ncr:issue', from: ['issued'] },
  acknowledge: { side: 'responder', permission: 'ncr:respond', from: ['issued'] },
  respond: { side: 'responder', permission: 'ncr:respond', from: ['acknowledged'] },
  rectified: { side: 'responder', permission: 'ncr:respond', from: ['accepted'] },
  reinspection: {
    side: 'responder',
    permission: 'ncr:respond',
    from: ['rectified', 're_inspection'],
  },
  close: { side: 'reviewer', permission: 'ncr:close', from: ['re_inspection'] },
  effectiveness: { side: 'reviewer', permission: 'ncr:verify', from: ['closed'] },
} as const satisfies Readonly<Record<string, NcrRule>>;

/** Companies whose work a report can be about. */
export const RESPONSIBLE_TYPES: ReadonlySet<string> = new Set([
  'main_contractor',
  'enabling_contractor',
  'nominated_subcontractor',
  'domestic_subcontractor',
  'supplier',
]);

export const FINISHED_NCR: ReadonlySet<string> = new Set([
  'closed',
  'effectiveness_checked',
  'void',
]);

export const companyOfSide = (
  side: NcrSide,
  ncr: {
    readonly issuerOrgId: string;
    readonly reviewerOrgId: string;
    readonly respondingOrgId: string | null;
  },
): string | null =>
  ({ issuer: ncr.issuerOrgId, reviewer: ncr.reviewerOrgId, responder: ncr.respondingOrgId })[side];

/** Whether an inspection request checks the defect of this report again. */
export function checksAgain(
  ncr: {
    readonly projectId: string;
    readonly respondingOrgId: string | null;
    readonly locationPath: string | null;
    readonly rectifiedAt: Date | null;
    readonly disciplineCode: string;
    readonly wbsNodeId: string | null;
  },
  request: {
    readonly kind: string;
    readonly projectId: string;
    readonly ownerOrgId: string;
    readonly counterpartOrgId: string | null;
    readonly status: string;
    readonly createdAt: Date;
    readonly disciplineCode: string;
    readonly wbsNodeId: string;
    readonly locationPath: string | null;
  },
): boolean {
  const place = ncr.locationPath;
  const isThere =
    place !== null &&
    (request.locationPath === place || request.locationPath?.startsWith(`${place}/`) === true);
  const isSent =
    request.counterpartOrgId !== null &&
    request.status !== 'draft' &&
    request.status !== 'cancelled';
  const isNewer = ncr.rectifiedAt !== null && request.createdAt >= ncr.rectifiedAt;
  // A check of other work says nothing about this defect.
  const isSameWork =
    request.disciplineCode.toUpperCase() === ncr.disciplineCode.toUpperCase() &&
    (ncr.wbsNodeId === null || request.wbsNodeId === ncr.wbsNodeId);
  return (
    request.kind === 'work' &&
    request.projectId === ncr.projectId &&
    request.ownerOrgId === ncr.respondingOrgId &&
    isThere &&
    isSent &&
    isNewer &&
    isSameWork
  );
}
