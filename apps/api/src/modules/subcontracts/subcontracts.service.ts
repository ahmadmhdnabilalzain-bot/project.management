/** The subcontracts of a main contractor and the versions of their terms (C-6). */
import { randomUUID } from 'node:crypto';
import {
  type BackChargeSummary,
  SUBCONTRACT_LIST_MAX,
  type SubcontractCreated,
  type SubcontractDetail,
  type SubcontractList,
  type SubcontractTermsInput,
  type SubcontractTermsVersion,
} from '@pm/contracts';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { StaleVersionError } from '../../platform/concurrency/index.js';
import { isUniqueViolation } from '../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { backCharge, subcontractTerm } from './persistence/schema.js';
import { ownSubcontract, ownSubcontracts, type OwnSubcontract } from './subcontracts.access.js';
import { summaryOf } from './back-charge.present.js';
import type { SubcontractCaller, SubcontractDecisions } from './subcontracts.decisions.js';
import { redactedMoneyError } from './subcontracts.errors.js';

export interface SubcontractDependencies {
  readonly decisions: Pick<SubcontractDecisions, 'require' | 'may'>;
  readonly audit: Pick<AuditWriter, 'record'>;
}

const header = (contract: OwnSubcontract) => ({
  contractId: contract.id,
  reference: contract.reference,
  title: contract.title,
  subcontractorParticipantId: contract.subcontractorParticipantId,
});

const versionOf = (row: typeof subcontractTerm.$inferSelect): SubcontractTermsVersion => ({
  id: row.id,
  pricing: row.pricing as SubcontractTermsVersion['pricing'],
  scope: row.scope,
  payWhenPaid: row.payWhenPaid,
  longStopDays: row.longStopDays,
  backChargeResponseDays: row.backChargeResponseDays,
  recordedAt: row.createdAt.toISOString(),
});

/** The terms of a subcontract, the newest first. */
export function termsOf(tx: TenantTransaction, contractId: string) {
  return tx
    .select()
    .from(subcontractTerm)
    .where(eq(subcontractTerm.contractId, contractId))
    .orderBy(desc(subcontractTerm.version));
}

export class SubcontractService {
  constructor(private readonly deps: SubcontractDependencies) {}

  async list(tx: TenantTransaction, caller: SubcontractCaller): Promise<SubcontractList> {
    await this.deps.decisions.require(tx, caller, 'subcontract:view');
    const found = await ownSubcontracts(tx, caller, SUBCONTRACT_LIST_MAX + 1);
    const shown = found.slice(0, SUBCONTRACT_LIST_MAX);
    const ids = shown.map((contract) => contract.id);
    const withTerms = new Set(
      (
        await tx
          .selectDistinct({ id: subcontractTerm.contractId })
          .from(subcontractTerm)
          .where(inArray(subcontractTerm.contractId, ids))
      ).map((row) => row.id),
    );
    const open = new Map(
      (
        await tx
          .select({ id: backCharge.contractId, count: sql<number>`count(*)::int` })
          .from(backCharge)
          .where(
            and(
              inArray(backCharge.contractId, ids),
              inArray(backCharge.status, ['raised', 'notified', 'disputed']),
            ),
          )
          .groupBy(backCharge.contractId)
      ).map((row) => [row.id, row.count]),
    );
    return {
      items: shown.map((contract) => ({
        ...header(contract),
        hasTerms: withTerms.has(contract.id),
        openBackCharges: open.get(contract.id) ?? 0,
      })),
      truncated: found.length > SUBCONTRACT_LIST_MAX,
    };
  }

  async get(
    tx: TenantTransaction,
    caller: SubcontractCaller,
    contractId: string,
  ): Promise<SubcontractDetail> {
    await this.deps.decisions.require(tx, caller, 'subcontract:view');
    const contract = await ownSubcontract(tx, caller, contractId);
    const terms = await termsOf(tx, contractId);
    const charges: BackChargeSummary[] = [];
    let truncated = false;
    if (this.deps.decisions.may(caller, 'back_charge:view')) {
      const rows = await tx
        .select()
        .from(backCharge)
        .where(eq(backCharge.contractId, contractId))
        .orderBy(desc(backCharge.createdAt), desc(backCharge.id))
        .limit(SUBCONTRACT_LIST_MAX + 1);
      truncated = rows.length > SUBCONTRACT_LIST_MAX;
      charges.push(...rows.slice(0, SUBCONTRACT_LIST_MAX).map(summaryOf));
    }
    return {
      ...header(contract),
      terms: terms.map(versionOf),
      backCharges: charges,
      backChargesTruncated: truncated,
      canSetTerms: this.deps.decisions.may(caller, 'subcontract:edit'),
      canRaise: this.deps.decisions.may(caller, 'back_charge:create'),
    };
  }

  /** Terms are never changed in place: each call is the next version. */
  async addTerms(
    tx: TenantTransaction,
    caller: SubcontractCaller,
    contractId: string,
    input: SubcontractTermsInput,
  ): Promise<SubcontractCreated> {
    await this.deps.decisions.require(tx, caller, 'subcontract:edit');
    await ownSubcontract(tx, caller, contractId);
    const [latest] = await termsOf(tx, contractId).limit(1);
    const id = randomUUID();
    try {
      await tx.insert(subcontractTerm).values({
        ...input,
        id,
        tenantId: caller.principal.tenantId,
        projectId: caller.projectId,
        contractId,
        createdBy: caller.principal.userId,
        version: (latest?.version ?? 0) + 1,
      });
    } catch (error) {
      // Somebody else recorded the same version first.
      if (isUniqueViolation(error, 'subcontract_term_version_uq')) {
        throw new StaleVersionError(latest?.version ?? 0, (latest?.version ?? 0) + 1);
      }
      throw redactedMoneyError(error);
    }
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action: 'subcontract_term.recorded',
      recordType: 'subcontract_term',
      recordId: id,
      after: { projectId: caller.projectId, participantId: caller.participantId },
    });
    return { id, ref: null };
  }
}
