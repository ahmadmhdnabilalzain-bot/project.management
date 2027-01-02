/** What a caller is shown of a permit: everything their company may read, or nothing. */
import {
  PTW_TYPES,
  type PermitDetail,
  type PermitList,
  type PtwStatus,
  type PtwTypeKey,
} from '@pm/contracts';
import type { Clock } from '../../../platform/events/clock.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { effectiveStatus, isOver, usableNow } from './domain/lifecycle.js';
import { seesWhole, type Viewer } from './domain/parties.js';
import { may } from '../hse.access.js';
import type { Caller } from '../hse.commands.js';
import type { CompanyName } from '../hse.places.repository.js';
import { canSee } from './permit.access.js';
import { permitActions } from './permit.actions.js';
import type { PermitEvaluation } from './permit.evaluation.js';
import { permitNotFound } from './permit.errors.js';
import type { PermitRepository, StoredPermit } from './permit.repository.js';

export type { Caller };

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

function summaryOf(
  permit: StoredPermit,
  now: Date,
  { viewer, names }: Reading,
): PermitList['items'][number] {
  const holderName = names.get(permit.ownerOrgId);
  // Every holder is a company on record: a missing one is a fault, not an empty name.
  if (holderName === undefined) throw new Error(`No company for permit ${permit.id}.`);
  return {
    id: permit.id,
    ref: permit.ref,
    type: permit.typeKey as PtwTypeKey,
    status: statusOf(permit, now),
    usableNow: usableNow(permit.status as PtwStatus, permit, now),
    locationNodeId: permit.locationNodeId,
    wbsNodeId: seesWhole(viewer, permit.ownerOrgId) ? permit.wbsNodeId : null,
    ownerOrgId: permit.ownerOrgId,
    holderName,
    validFrom: permit.validFrom.toISOString(),
    validTo: permit.validTo.toISOString(),
    rowVersion: permit.rowVersion,
  };
}

interface Reading {
  readonly viewer: Viewer;
  readonly names: ReadonlyMap<string, CompanyName>;
}

/** What another contractor gets beside the summary: nothing of what the permit says. */
const WITHHELD = {
  limited: true,
  description: null,
  lang: null,
  holderUserId: null,
  issuerUserId: null,
  authoriserUserId: null,
  files: {},
  team: null,
  readings: [],
  checks: [],
  conflicts: [],
  history: [],
  suspendedReason: null,
  renewalRequest: null,
  rejectedReason: null,
  openStep: null,
} satisfies Partial<PermitDetail>;

function renewalRequestOf(permit: StoredPermit): PermitDetail['renewalRequest'] {
  const { renewalRequestedTo: to, renewalRequestedBy: by, renewalRequestedAt: at } = permit;
  if (to === null || by === null || at === null) return null;
  return { validTo: to.toISOString(), requestedBy: by, at: at.toISOString() };
}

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
    const names = await repository.companyNames(
      tx,
      page.map((permit) => permit.ownerOrgId),
    );
    return {
      items: page.map((permit) => summaryOf(permit, now, { viewer: principal, names })),
      next: rows.length > limit ? (page.at(-1)?.position ?? null) : null,
    };
  }

  async detail(tx: TenantTransaction, caller: Caller, id: string): Promise<PermitDetail> {
    const { repository, evaluation, openStepOf, clock } = this.deps;
    const permit = await this.visible(tx, caller, id);
    const now = clock.now();
    const { principal } = caller;
    const names = await repository.companyNames(tx, [permit.ownerOrgId]);
    const summary = summaryOf(permit, now, { viewer: principal, names });
    const { twoRole } = PTW_TYPES[permit.typeKey as PtwTypeKey];
    const status = statusOf(permit, now);
    const over = isOver(status);
    const conflicts = over ? [] : await evaluation.conflicts(tx, permit, now);
    // Asked before anything is withheld: another contractor may still stop the work.
    const actions = permitActions(caller, {
      permit,
      status,
      now,
      stopper:
        permit.suspendedOrgId === null
          ? []
          : await repository.appointments(tx, permit.projectId, permit.suspendedOrgId),
      renewalDays: (await repository.renewals(tx, id)).map((one) => one.renewalDate),
      hasOpenConflict: conflicts.some((one) => !one.acknowledged),
    });
    if (!seesWhole(principal, permit.ownerOrgId)) {
      return { ...summary, ...WITHHELD, twoRole, actions };
    }
    const own = permit.ownerOrgId === principal.orgId;
    const team = own ? await repository.team(tx, id) : null;
    const openStep =
      permit.workflowInstanceId === null || over
        ? null
        : await openStepOf(tx, permit.workflowInstanceId, principal.orgId, principal.userId);
    return {
      ...summary,
      limited: false,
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
      conflicts: conflicts.map((one) => ({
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
      twoRole,
      actions,
      suspendedReason: permit.suspendedReason,
      renewalRequest: over ? null : renewalRequestOf(permit),
      rejectedReason: permit.rejectedReason,
      openStep,
    };
  }
}
