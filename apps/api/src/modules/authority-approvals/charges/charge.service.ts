/**
 * The fees a company paid for a visit (design §2.6.4, §3.2): it reads and types its own, with
 * `noc:view_fee`, and typing also needs `noc:edit`. The amount stays out of the audit log.
 * Correcting a fee needs the version that was read; typing the first one has none to give.
 */
import type {
  AuthorityCharge,
  AuthorityChargeInput,
  AuthorityChargeKind,
  AuthorityChargeList,
} from '@pm/contracts';
import {
  assertRowVersionMatches,
  PreconditionRequiredError,
  StaleVersionError,
} from '../../../platform/concurrency/row-version.js';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import { isUniqueViolation } from '../../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { AuthorityVisitRepository } from '../inspections/inspection.repository.js';
import { inTheFuture } from '../penalties/penalty.errors.js';
import { type Caller, may } from '../register/authority.access.js';
import { forbidden, referenceInvalid, requirementNotFound } from '../register/authority.errors.js';
import type { AuthorityChargeRepository, ChargeRow } from './charge.repository.js';

export const CHARGE_RECORD_TYPE = 'authority_charge';

export interface ChargeDependencies {
  readonly charges: AuthorityChargeRepository;
  readonly visits: Pick<AuthorityVisitRepository, 'find'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

const mayRecord = (caller: Caller): boolean =>
  may(caller, 'noc:view_fee') && may(caller, 'noc:edit');

const toCharge = (row: ChargeRow): AuthorityCharge => ({
  kind: row.chargeKind as AuthorityChargeKind,
  inspectionId: row.inspectionId,
  amountMinor: row.amountMinor,
  currency: 'AED',
  receiptNo: row.receiptNo,
  paidOn: row.paidOn,
  reimbursable: row.reimbursable,
  rowVersion: row.rowVersion,
});

export class AuthorityChargeService {
  constructor(private readonly deps: ChargeDependencies) {}

  async list(
    tx: TenantTransaction,
    caller: Caller,
    inspectionId: string,
  ): Promise<AuthorityChargeList> {
    await this.assertVisit(tx, caller.projectId, inspectionId);
    const rows = await this.deps.charges.list(tx, caller.projectId, inspectionId);
    return { items: rows.map(toCharge), mayRecord: mayRecord(caller) };
  }

  async record(
    tx: TenantTransaction,
    caller: Caller,
    of: { readonly inspectionId: string; readonly kind: AuthorityChargeKind },
    write: { readonly input: AuthorityChargeInput; readonly expectedRowVersion?: number },
  ): Promise<AuthorityCharge> {
    const { charges, audit, clock } = this.deps;
    const { principal, projectId } = caller;
    const { input, expectedRowVersion } = write;
    if (!mayRecord(caller)) throw forbidden();
    await this.assertVisit(tx, projectId, of.inspectionId);
    if (input.paidOn !== undefined && input.paidOn > dubaiDateOf(clock.now())) {
      throw inTheFuture('paidOn');
    }
    const values = {
      amountMinor: input.amountMinor,
      currency: input.currency,
      receiptNo: input.receiptNo ?? null,
      paidOn: input.paidOn ?? null,
      reimbursable: input.reimbursable,
      updatedBy: principal.userId,
    };
    const existing = (await charges.list(tx, projectId, of.inspectionId)).find(
      (row) => row.chargeKind === of.kind,
    );
    if (existing !== undefined) {
      if (expectedRowVersion === undefined) throw new PreconditionRequiredError();
      assertRowVersionMatches(expectedRowVersion, existing.rowVersion);
    } else if (expectedRowVersion !== undefined) {
      // They hold a version of a fee that is not there.
      throw new StaleVersionError(expectedRowVersion, 0);
    }
    try {
      if (existing === undefined) {
        await charges.insert(tx, {
          ...values,
          tenantId: principal.tenantId,
          projectId,
          ownerOrgId: principal.orgId,
          inspectionId: of.inspectionId,
          chargeKind: of.kind,
        });
      } else if (!(await charges.update(tx, existing, values))) {
        throw new StaleVersionError(existing.rowVersion, existing.rowVersion + 1);
      }
    } catch (error) {
      if (isUniqueViolation(error, 'authority_charges_receipt_uq')) {
        throw referenceInvalid('receiptNo');
      }
      // A colleague typed the first one between the read and the insert.
      if (isUniqueViolation(error, 'authority_charges_once_uq')) {
        throw new StaleVersionError(0, 1);
      }
      throw error;
    }
    // The audit log is read more widely than the fee: it names the visit and the kind only.
    await audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'authority_charge.recorded',
      recordType: CHARGE_RECORD_TYPE,
      recordId: of.inspectionId,
      after: { kind: of.kind },
    });
    const rows = await charges.list(tx, projectId, of.inspectionId);
    const saved = rows.find((row) => row.chargeKind === of.kind);
    if (saved === undefined) throw new Error('A charge just written cannot be read back.');
    return toCharge(saved);
  }

  private async assertVisit(
    tx: TenantTransaction,
    projectId: string,
    inspectionId: string,
  ): Promise<void> {
    if ((await this.deps.visits.find(tx, projectId, inspectionId)) === null) {
      throw requirementNotFound();
    }
  }
}
