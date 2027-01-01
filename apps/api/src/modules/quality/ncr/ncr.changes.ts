/** What every change of a report shares: the lock, the version read, the state and the audit. */
import type { NcrStatus } from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { DomainError } from '../../../platform/errors/domain-error.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { Caller } from '../inspections/inspection.read.js';
import { mayOnNcr } from './ncr.access.js';
import { ncrForbidden, ncrNotOpen } from './ncr.errors.js';
import type { NcrReads } from './ncr.read.js';
import type { NcrChanges, NcrRepository, StoredNcr } from './ncr.repository.js';

export const NCR_RECORD_TYPE = 'ncr';

/** A change names the report, the version read and who asks. */
export interface NcrChange {
  readonly caller: Caller;
  readonly id: string;
  readonly expectedRowVersion: number;
}

/** Which company of the report acts. */
export type NcrSide = 'issuer' | 'reviewer' | 'responder';

const ORG_OF: Record<NcrSide, (ncr: StoredNcr) => string | null> = {
  issuer: (ncr) => ncr.issuerOrgId,
  reviewer: (ncr) => ncr.reviewerOrgId,
  responder: (ncr) => ncr.respondingOrgId,
};

const FINISHED: ReadonlySet<string> = new Set(['closed', 'effectiveness_checked', 'void']);

export interface Rule {
  readonly side: NcrSide;
  readonly permission: Permission;
  readonly from: readonly NcrStatus[];
  /** What an open report in another state answers. */
  readonly otherwise: () => DomainError;
}

export class NcrWrites {
  constructor(
    private readonly deps: {
      readonly repository: NcrRepository;
      readonly reads: NcrReads;
      readonly audit: Pick<AuditWriter, 'record'>;
      readonly clock: Clock;
    },
  ) {}

  /** The report, locked, once the caller's company, right, version and its state allow the act. */
  async held(
    tx: TenantTransaction,
    { caller, id, expectedRowVersion }: NcrChange,
    rule: Rule,
  ): Promise<StoredNcr> {
    const ncr = await this.deps.reads.visible(tx, caller, id, { lock: true });
    const { principal, projectId } = caller;
    const isSide = ORG_OF[rule.side](ncr) === principal.orgId;
    if (!isSide || !mayOnNcr(principal, projectId, rule.permission, ncr)) throw ncrForbidden();
    assertRowVersionMatches(expectedRowVersion, ncr.rowVersion);
    if (!rule.from.includes(ncr.status as NcrStatus)) {
      throw FINISHED.has(ncr.status) && !rule.from.includes('closed')
        ? ncrNotOpen()
        : rule.otherwise();
    }
    return ncr;
  }

  touch(tx: TenantTransaction, caller: Caller, id: string, changes: NcrChanges): Promise<void> {
    return this.deps.repository.update(tx, id, {
      ...changes,
      updatedBy: caller.principal.userId,
      updatedAt: this.deps.clock.now(),
    });
  }

  record(
    tx: TenantTransaction,
    { principal }: Caller,
    id: string,
    action: string,
    after: Readonly<Record<string, unknown>> = {},
    /** The state this replaces. The writer hashes both states and stores neither. */
    before?: Readonly<Record<string, unknown>>,
  ): Promise<unknown> {
    return this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action,
      recordType: NCR_RECORD_TYPE,
      recordId: id,
      after,
      before,
    });
  }
}
