/**
 * What the caller may do with a permit now, so that a screen offers only that. Each rule repeats
 * the guard of its command (`permit.lifecycle.service.ts`, `permit.renewal.service.ts`), which
 * stays the authority: an offered action can still be refused by the checks or the clock.
 */
import { PTW_TYPES, type PermitAction, type PtwStatus, type PtwTypeKey } from '@pm/contracts';
import type { Permission } from '@pm/policy';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import { may } from '../hse.access.js';
import type { Caller } from '../hse.commands.js';
import { isOver, withinTotal } from './domain/lifecycle.js';
import { mayLift, mayTakeOverStop, type Appointment } from './domain/parties.js';
import { WORKING } from './permit.command.js';
import type { StoredPermit } from './permit.repository.js';

export interface ActionFacts {
  readonly permit: StoredPermit;
  readonly status: PtwStatus;
  readonly now: Date;
  /** Of the company that stopped the work; empty when nobody did. */
  readonly stopper: readonly Appointment[];
  /** Dubai days on which the permit was already renewed. */
  readonly renewalDays: readonly string[];
  readonly hasOpenConflict: boolean;
}

export function permitActions(
  { principal, projectId }: Caller,
  { permit, status, now, stopper, renewalDays, hasOpenConflict }: ActionFacts,
): PermitAction[] {
  if (isOver(status)) return [];
  const { userId, orgId } = principal;
  const holds = (permission: Permission) => may(principal, projectId, permission, permit);
  const own = permit.ownerOrgId === orgId;
  const draft = status === 'requested' || status === 'rejected';
  const type = PTW_TYPES[permit.typeKey as PtwTypeKey];
  const stoppedBy = permit.suspendedOrgId ?? permit.ownerOrgId;
  const renewable =
    status === 'renewal_due' &&
    !renewalDays.includes(dubaiDateOf(now)) &&
    withinTotal(permit.validFrom, new Date(permit.validTo.getTime() + 1), type.maxTotalDays);

  const allowed: Readonly<Record<PermitAction, boolean>> = {
    edit: own && draft && holds('ptw:edit'),
    // A gas test or a confirmation, for as long as the permit runs: a restart needs fresh ones.
    record: own && holds('ptw:edit'),
    submit: own && draft && holds('ptw:submit'),
    acknowledge:
      own &&
      !draft &&
      hasOpenConflict &&
      userId !== permit.holderUserId &&
      userId !== permit.createdBy &&
      holds('ptw:issue'),
    accept:
      own &&
      status === (type.twoRole ? 'authorised' : 'issued') &&
      userId !== permit.issuerUserId &&
      userId !== permit.authoriserUserId &&
      holds('ptw:edit'),
    suspend:
      holds('ptw:suspend') &&
      (WORKING.has(status) ||
        (status === 'suspended' && mayTakeOverStop(principal, stoppedBy, stopper))),
    lift:
      status === 'suspended' &&
      userId !== permit.suspendedBy &&
      holds('ptw:suspend') &&
      mayLift(principal, stoppedBy, stopper),
    close: own && WORKING.has(status) && holds('ptw:close'),
    requestRenewal: own && renewable && holds('ptw:edit'),
    renew:
      own &&
      renewable &&
      permit.renewalRequestedBy !== null &&
      userId !== permit.renewalRequestedBy &&
      userId !== permit.holderUserId &&
      holds('ptw:renew'),
  };
  return (Object.keys(allowed) as PermitAction[]).filter((action) => allowed[action]);
}
