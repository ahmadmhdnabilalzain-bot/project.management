/**
 * What every command on a permit does first: lock it, check who asks and what they read, and only
 * then ask the clock. Nothing is done to a permit that ended.
 */
import type { PtwStatus } from '@pm/contracts';
import type { Permission } from '@pm/policy';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import { may } from './permit.access.js';
import { pastValidity, permitForbidden } from './permit.errors.js';
import type { PermitReads } from './permit.read.js';
import { statusOf } from './permit.status.js';
import type { PermitRepository, StoredPermit } from './permit.repository.js';
import type { Change } from './permit.service.js';

export interface CommandDependencies {
  readonly reads: PermitReads;
  readonly clock: Clock;
  readonly repository: Pick<PermitRepository, 'lockPlaces'>;
}

export interface CommandOptions {
  /**
   * For a step that puts work on, or back on: wait for the place lock first, so that what the step
   * judges and records counts from its turn, not from when it began to wait.
   */
  readonly underPlaceLock?: boolean;
}

export interface HeldPermit {
  readonly permit: StoredPermit;
  readonly now: Date;
  readonly status: PtwStatus;
}

/**
 * The statuses a permit can be stopped in, and closed from (design §3.1). A stopped permit is not
 * closed: the stop is lifted first, by whoever may lift it.
 */
export const WORKING: ReadonlySet<PtwStatus> = new Set(['active', 'renewal_due']);

/** Issued and not yet taken over can be stopped too: the stop keeps it from going to work. */
export const STOPPABLE: ReadonlySet<PtwStatus> = new Set([...WORKING, 'issued', 'authorised']);

/** A stop, an approval and closing all answer or void what was asked for. */
export const NO_RENEWAL_REQUEST = {
  renewalRequestedTo: null,
  renewalRequestedBy: null,
  renewalRequestedAt: null,
} as const;

export async function heldPermit(
  { reads, clock, repository }: CommandDependencies,
  tx: TenantTransaction,
  { caller, id, expectedRowVersion }: Change,
  permission: Permission,
  { underPlaceLock = false }: CommandOptions = {},
): Promise<HeldPermit> {
  const permit = await reads.visible(tx, caller, id, { lock: true });
  if (!may(caller.principal, caller.projectId, permission, permit)) throw permitForbidden();
  assertRowVersionMatches(expectedRowVersion, permit.rowVersion);
  if (underPlaceLock) await repository.lockPlaces(tx, permit.projectId);
  // Read after the locks: a wait does not carry a command past the end.
  const now = clock.now();
  const status = statusOf(permit, now);
  if (status === 'expired' || status === 'closed') throw pastValidity();
  return { permit, now, status };
}

/** The same, for a command only the permit's own company gives. */
export async function ownPermit(
  deps: CommandDependencies,
  tx: TenantTransaction,
  change: Change,
  permission: Permission,
  options?: CommandOptions,
): Promise<HeldPermit> {
  const held = await heldPermit(deps, tx, change, permission, options);
  if (held.permit.ownerOrgId !== change.caller.principal.orgId) throw permitForbidden();
  return held;
}
