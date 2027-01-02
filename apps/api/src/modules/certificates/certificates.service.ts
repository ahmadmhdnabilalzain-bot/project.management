/**
 * Payment certificates of a main contract (`docs/design/commercial.md`, C-7; spec 05 section 6.1):
 * the contractor's own working of its claim from its bill. Each is cumulative to date; what was
 * certified before is the net valuation of its last issued one.
 */
import { randomUUID } from 'node:crypto';
import {
  BOQ_CURRENCY,
  CERTIFICATE_LIST_MAX,
  type CertificateDetail,
  type CertificateFigures,
  type CertificateList,
  type CreateCertificate,
  type SaveCertificate,
} from '@pm/contracts';
import { and, eq, sql } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { StaleVersionError } from '../../platform/concurrency/index.js';
import { sqlStateOf } from '../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import { retentionInForce } from '../commercial-terms/index.js';
import { contractParties, getContract, getContractValue } from '../contracts/index.js';
import type { CertificateCaller, CertificateDecisions } from './certificates.decisions.js';
import {
  alreadyIssued,
  billInvalid,
  certificateNotFound,
  contractInvalid,
  draftExists,
  itemUnpriced,
  lineInvalid,
  redactedMoneyError,
  sumMissing,
} from './certificates.errors.js';
import {
  findCertificate,
  findOwnBill,
  insertLines,
  lastCertificate,
  linesOf,
  listCertificates,
  pricedItems,
} from './certificates.repository.js';
import { type CertificateBasis, lineValue, valuationOf } from './certificates.valuation.js';
import { type CertificateRow, detailOf, figuresOf, summaryOf } from './certificates.views.js';
import { paymentCertificate, paymentCertificateLine } from './persistence/schema.js';

export interface CertificateDependencies {
  readonly decisions: Pick<CertificateDecisions, 'require' | 'may'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

const NO_FIGURES: CertificateFigures = {
  approvedVariationsMinor: 0,
  variationsValuedMinor: 0,
  materialsInvoicesMinor: 0,
  materialsRateBp: 0,
  otherAdditionsMinor: 0,
  advancePaidMinor: 0,
  backChargesMinor: 0,
  otherDeductionsMinor: 0,
};

const stored = (figures: CertificateFigures) => ({
  approvedVariationsMinor: BigInt(figures.approvedVariationsMinor),
  variationsValuedMinor: BigInt(figures.variationsValuedMinor),
  materialsInvoicesMinor: BigInt(figures.materialsInvoicesMinor),
  materialsRateBp: figures.materialsRateBp,
  otherAdditionsMinor: BigInt(figures.otherAdditionsMinor),
  advancePaidMinor: BigInt(figures.advancePaidMinor),
  backChargesMinor: BigInt(figures.backChargesMinor),
  otherDeductionsMinor: BigInt(figures.otherDeductionsMinor),
});

const computed = (
  basis: CertificateBasis,
  figures: CertificateFigures,
  lines: Parameters<typeof valuationOf>[2],
) => {
  const valuation = valuationOf(basis, figures, lines);
  return {
    ...stored(figures),
    contractSumMinor: basis.contractSumMinor,
    retentionBp: basis.retentionBp,
    retentionCapBp: basis.retentionCapBp,
    previouslyCertifiedMinor: basis.previouslyCertifiedMinor,
    adjustedSumMinor: valuation.adjustedSumMinor,
    measuredMinor: valuation.measuredMinor,
    materialsMinor: valuation.materialsMinor,
    grossMinor: valuation.grossMinor,
    retentionMinor: valuation.retentionMinor,
    advanceRecoveredMinor: valuation.advanceRecoveredMinor,
    netValuationMinor: valuation.netValuationMinor,
    netThisPeriodMinor: valuation.netThisPeriodMinor,
  };
};

export class CertificateService {
  constructor(private readonly deps: CertificateDependencies) {}

  async list(tx: TenantTransaction, caller: CertificateCaller): Promise<CertificateList> {
    await this.deps.decisions.require(tx, caller, 'ipc:view');
    const rows = await listCertificates(tx, caller.projectId, CERTIFICATE_LIST_MAX);
    return { items: rows.map(summaryOf) };
  }

  async get(
    tx: TenantTransaction,
    caller: CertificateCaller,
    id: string,
  ): Promise<CertificateDetail> {
    await this.deps.decisions.require(tx, caller, 'ipc:view');
    const row = await this.visible(tx, caller, id);
    return detailOf(row, await linesOf(tx, row.id));
  }

  async create(
    tx: TenantTransaction,
    caller: CertificateCaller,
    input: CreateCertificate,
  ): Promise<CertificateDetail> {
    await this.deps.decisions.require(tx, caller, 'ipc:create');
    await this.assertOwnMainContract(tx, caller, input.contractId);
    const bill = await findOwnBill(tx, input.billId, caller.principal.orgId);
    if (bill === undefined || bill.contractId !== input.contractId) throw billInvalid();
    const previous = await lastCertificate(tx, input.contractId);
    if (previous?.status === 'draft') throw draftExists();
    const carried = new Map(
      (previous === undefined ? [] : await linesOf(tx, previous.id)).map((line) => [
        line.lineageId,
        line,
      ]),
    );
    const id = randomUUID();
    const owner = {
      tenantId: caller.principal.tenantId,
      projectId: caller.projectId,
      ownerOrgId: caller.principal.orgId,
    };
    const lines = (await pricedItems(tx, bill.id)).map(({ item, priceMinor }, index) => {
      const measured = item.kind === 'measured';
      const before = carried.get(item.lineageId);
      const progress = {
        measured,
        priceMinor: priceMinor === null ? null : BigInt(priceMinor),
        doneQuantity: measured ? (before?.doneQuantity ?? '0') : null,
        completeBp: measured ? null : (before?.completeBp ?? 0),
      };
      return {
        ...owner,
        ...progress,
        id: randomUUID(),
        certificateId: id,
        itemId: item.id,
        lineageId: item.lineageId,
        sortNo: index + 1,
        itemNo: item.itemNo,
        descriptionEn: item.descriptionEn,
        descriptionAr: item.descriptionAr,
        unit: item.unit,
        quantity: item.quantity,
        valueMinor: lineValue(progress),
      };
    });
    const basis = {
      ...(await this.basisOf(tx, input.contractId, input.periodEnd)),
      previouslyCertifiedMinor: previous?.netValuationMinor ?? 0n,
    };
    const figures = previous === undefined ? NO_FIGURES : figuresOf(previous);
    await this.storing(async () => {
      await tx.insert(paymentCertificate).values({
        ...owner,
        ...computed(basis, figures, lines),
        id,
        contractId: input.contractId,
        billId: bill.id,
        certificateNo: (previous?.certificateNo ?? 0) + 1,
        periodEnd: input.periodEnd,
        currency: BOQ_CURRENCY,
        createdBy: caller.principal.userId,
        createdAt: this.deps.clock.now(),
      });
      await insertLines(tx, lines);
    });
    await this.note(tx, caller, 'created', id);
    return this.get(tx, caller, id);
  }

  async save(
    tx: TenantTransaction,
    caller: CertificateCaller,
    id: string,
    input: SaveCertificate,
    rowVersion: number,
  ): Promise<CertificateDetail> {
    await this.deps.decisions.require(tx, caller, 'ipc:edit');
    const row = await this.draft(tx, caller, id, rowVersion);
    const lines = new Map((await linesOf(tx, id)).map((line) => [line.itemId, line]));
    const changed = input.lines.map((sent) => {
      const line = lines.get(sent.itemId);
      if (line === undefined || line.measured !== (sent.doneQuantity !== undefined)) {
        throw lineInvalid();
      }
      const progress = {
        measured: line.measured,
        priceMinor: line.priceMinor,
        doneQuantity: sent.doneQuantity ?? null,
        completeBp: sent.completeBp ?? null,
      };
      const next = { ...line, ...progress, valueMinor: lineValue(progress) };
      lines.set(line.itemId, next);
      return next;
    });
    const basis = {
      ...(await this.basisOf(tx, row.contractId, input.periodEnd)),
      previouslyCertifiedMinor: row.previouslyCertifiedMinor,
    };
    await this.storing(async () => {
      for (const line of changed) {
        await tx
          .update(paymentCertificateLine)
          .set({
            doneQuantity: line.doneQuantity,
            completeBp: line.completeBp,
            valueMinor: line.valueMinor,
          })
          .where(eq(paymentCertificateLine.id, line.id));
      }
      await this.write(tx, row, {
        ...computed(basis, input.figures, [...lines.values()]),
        periodEnd: input.periodEnd,
      });
    });
    await this.note(tx, caller, 'saved', id);
    return this.get(tx, caller, id);
  }

  async issue(
    tx: TenantTransaction,
    caller: CertificateCaller,
    id: string,
    rowVersion: number,
  ): Promise<CertificateDetail> {
    await this.deps.decisions.require(tx, caller, 'ipc:submit');
    const row = await this.draft(tx, caller, id, rowVersion);
    const unpriced = (await linesOf(tx, id)).some(
      (line) =>
        line.priceMinor === null &&
        (Number(line.doneQuantity ?? '0') > 0 || (line.completeBp ?? 0) > 0),
    );
    if (unpriced) throw itemUnpriced();
    await this.write(tx, row, {
      status: 'issued',
      issuedBy: caller.principal.userId,
      issuedAt: sql`now()`,
    });
    await this.note(tx, caller, 'issued', id);
    return this.get(tx, caller, id);
  }

  /** `404` for a contract the company is no party of; only its contractor certifies. */
  private async assertOwnMainContract(
    tx: TenantTransaction,
    caller: CertificateCaller,
    contractId: string,
  ): Promise<void> {
    const header = await getContract(tx, contractId);
    const mine =
      header === null
        ? []
        : (await contractParties(tx, contractId)).filter(
            (party) => party.participantId === caller.participantId,
          );
    if (header === null || mine.length === 0) throw certificateNotFound();
    if (header.kind !== 'main' || !mine.some((party) => party.role === 'contractor')) {
      throw contractInvalid();
    }
  }

  private async basisOf(tx: TenantTransaction, contractId: string, periodEnd: string) {
    const value = await getContractValue(tx, contractId);
    if (value === null) throw sumMissing();
    const retention = await retentionInForce(tx, contractId, periodEnd);
    return {
      contractSumMinor: value.contractSumAedMinor,
      retentionBp: retention.rateBp,
      retentionCapBp: retention.capBp,
    };
  }

  private async visible(
    tx: TenantTransaction,
    caller: CertificateCaller,
    id: string,
    options?: { lock: boolean },
  ): Promise<CertificateRow> {
    const row = await findCertificate(tx, caller.projectId, id, options);
    if (row === undefined) throw certificateNotFound();
    return row;
  }

  /** The draft, locked, at the version the caller read. */
  private async draft(
    tx: TenantTransaction,
    caller: CertificateCaller,
    id: string,
    rowVersion: number,
  ): Promise<CertificateRow> {
    const row = await this.visible(tx, caller, id, { lock: true });
    if (row.rowVersion !== rowVersion) throw new StaleVersionError(rowVersion, row.rowVersion);
    if (row.status !== 'draft') throw alreadyIssued();
    return row;
  }

  private async write(
    tx: TenantTransaction,
    row: CertificateRow,
    values: Record<string, unknown>,
  ): Promise<void> {
    await tx
      .update(paymentCertificate)
      .set({ ...values, rowVersion: row.rowVersion + 1 })
      .where(
        and(eq(paymentCertificate.id, row.id), eq(paymentCertificate.rowVersion, row.rowVersion)),
      );
  }

  private async storing(write: () => Promise<void>): Promise<void> {
    try {
      await write();
    } catch (error) {
      // Two drafts of one contract made at once: the index lets one through.
      if (sqlStateOf(error) === '23505') throw draftExists();
      throw redactedMoneyError(error);
    }
  }

  /** The audit entry holds ids only: no figure and no hash of one. */
  private async note(
    tx: TenantTransaction,
    caller: CertificateCaller,
    action: string,
    id: string,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action: `payment_certificate.${action}`,
      recordType: 'payment_certificate',
      recordId: id,
      after: { projectId: caller.projectId, participantId: caller.participantId },
    });
  }
}
