/** What a caller is shown of a permit: everything their company may read, or nothing. */
import {
  PTW_TYPES,
  type PermitDetail,
  type PermitList,
  type PtwStatus,
  type PtwTypeKey,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { Clock } from '../../../platform/events/clock.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { effectiveStatus, isOver, usableNow } from './domain/lifecycle.js';
import { canSee, may } from './permit.access.js';
import type { PermitEvaluation } from './permit.evaluation.js';
import { permitNotFound } from './permit.errors.js';
import type { PermitRepository, StoredPermit } from './permit.repository.js';

export interface Caller {
  readonly principal: Principal;
  readonly projectId: string;
}

/** The open step of a workflow instance, for whoever may decide it. */
export type OpenStepOf = (
  tx: TenantTransaction,
  instanceId: string,
  organisationId: string,
  userId: string,
) => Promise<{
  readonly stepId: string;
  readonly stepKey: string;
  readonly rowVersion: number;
} | null>;

export const statusOf = (permit: StoredPermit, now: Date): PtwStatus =>
  effectiveStatus(permit.status as PtwStatus, permit.validTo, now);

/** Stands for "a company that is not the caller's": the policy narrows others by place alone. */
const ANOTHER_COMPANY = '00000000-0000-0000-0000-000000000000';

const summaryOf = (permit: StoredPermit, now: Date): PermitList['items'][number] => ({
  id: permit.id,
  ref: permit.ref,
  type: permit.typeKey as PtwTypeKey,
  status: statusOf(permit, now),
  usableNow: usableNow(permit.status as PtwStatus, permit, now),
  locationNodeId: permit.locationNodeId,
  wbsNodeId: permit.wbsNodeId,
  ownerOrgId: permit.ownerOrgId,
  validFrom: permit.validFrom.toISOString(),
  validTo: permit.validTo.toISOString(),
  rowVersion: permit.rowVersion,
});

export interface ReadDependencies {
  readonly repository: PermitRepository;
  readonly evaluation: PermitEvaluation;
  readonly openStepOf: OpenStepOf;
  readonly clock: Clock;
}

export class PermitReads {
  constructor(private readonly deps: ReadDependencies) {}

  /** A permit the caller may see; else `404`. */
  async visible(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    id: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<StoredPermit> {
    const permit = await this.deps.repository.find(tx, id, options);
    if (permit?.projectId !== projectId || !canSee(principal, projectId, permit)) {
      throw permitNotFound();
    }
    return permit;
  }

  async list(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    filter: {
      readonly status?: PtwStatus | undefined;
      readonly locationNodeId?: string | undefined;
      readonly after?: InstantPosition | undefined;
    },
    limit: number,
  ): Promise<{ items: PermitList['items']; next: InstantPosition | null }> {
    const { repository, clock } = this.deps;
    const now = clock.now();
    const places = await repository.places(tx, projectId);
    const readableFor = (ownerOrgId: string) =>
      places
        .filter(({ path }) =>
          may(principal, projectId, 'ptw:view', { ownerOrgId, locationPath: path }),
        )
        .map((place) => place.id);
    const rows = await repository.list(
      tx,
      projectId,
      {
        organisationId: principal.orgId,
        ownPlaces: readableFor(principal.orgId),
        otherPlaces: readableFor(ANOTHER_COMPANY),
      },
      filter,
      now,
      limit + 1,
    );
    const page = rows.slice(0, limit);
    return {
      items: page.map((permit) => summaryOf(permit, now)),
      next: rows.length > limit ? (page.at(-1)?.position ?? null) : null,
    };
  }

  async detail(tx: TenantTransaction, caller: Caller, id: string): Promise<PermitDetail> {
    const { repository, evaluation, openStepOf, clock } = this.deps;
    const permit = await this.visible(tx, caller, id);
    const now = clock.now();
    const { principal } = caller;
    const own = permit.ownerOrgId === principal.orgId;
    const over = isOver(statusOf(permit, now));
    const team = own ? await repository.team(tx, id) : null;
    const openStep =
      permit.workflowInstanceId === null || over
        ? null
        : await openStepOf(tx, permit.workflowInstanceId, principal.orgId, principal.userId);
    return {
      ...summaryOf(permit, now),
      description: permit.description,
      lang: permit.lang as PermitDetail['lang'],
      holderUserId: permit.holderUserId,
      issuerUserId: permit.issuerUserId,
      authoriserUserId: permit.authoriserUserId,
      files: permit.files,
      team: team as PermitDetail['team'],
      readings: (await repository.readings(tx, id)).map((reading) => ({
        kind: reading.kind as PermitDetail['readings'][number]['kind'],
        value: reading.value,
        withinLimit: reading.withinLimit,
        takenAt: reading.takenAt.toISOString(),
      })),
      checks: (await repository.latestChecks(tx, id)).map((check) => ({
        key: check.checkKey as PermitDetail['checks'][number]['key'],
        passed: check.passed,
        detail: check.detail as PermitDetail['checks'][number]['detail'],
      })),
      conflicts: over
        ? []
        : (await evaluation.conflicts(tx, permit, now)).map((one) => ({
            permitId: one.permit.id,
            ref: one.permit.ref,
            type: one.permit.typeKey as PtwTypeKey,
            acknowledged: one.acknowledged,
          })),
      history: (await repository.history(tx, id)).map((line) => ({
        from: line.fromStatus as PtwStatus | null,
        to: line.toStatus as PtwStatus,
        at: line.at.toISOString(),
        cause: line.cause as 'user' | 'expiry',
      })),
      twoRole: PTW_TYPES[permit.typeKey as PtwTypeKey].twoRole,
      suspendedReason: permit.suspendedReason,
      rejectedReason: permit.rejectedReason,
      openStep,
    };
  }
}
