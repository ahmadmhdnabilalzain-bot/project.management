/** The certificate as its requester and the consultant handle it. Decisions go to the engine. */
import { randomUUID } from 'node:crypto';
import {
  type CreateToc,
  TOC_LIST_MAX,
  type TocDetail,
  type TocList,
  type UpdateToc,
} from '@pm/contracts';
import { eq } from 'drizzle-orm';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import { StaleVersionError } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { lockProjectGate } from '../../../platform/database/project-gate-lock.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import type { NumberingService } from '../../../platform/numbering/index.js';
import type { WorkflowEngineService } from '../../platform/workflow/index.js';
import type { HandoverAccess, HandoverCaller } from '../handover.access.js';
import { noteHandover } from '../handover.audit.js';
import {
  completionDateInvalid,
  gateRefused,
  handoverForbidden,
  handoverNotFound,
  noReviewer,
  tocIssuerNotResolved,
  tocNotEditable,
  tocNotWithdrawable,
  tocScopeOverlap,
} from '../handover.errors.js';
import { ProjectCompanies } from '../handover.parties.js';
import type { CloseoutDeciders } from '../review/closeout-deciders.js';
import { TOC_RECORD_TYPE, toc } from '../persistence/toc-schema.js';
import { completionDateProblem } from './domain/completion-date.js';
import { firstRefusal } from './domain/gate.js';
import { ensureTocChain, TOC_TEMPLATE_KEY } from './toc-chain.js';
import { emitCompletionCorrected } from './toc.events.js';
import { grantTocSigners } from './toc-grants.js';
import { mayDate } from './toc-deciders.js';
import { issuerOf, takingOverContractors } from './toc-issuer.js';
import { gateInputs, type PopulationSources } from './toc-populations.js';
import { firstRecordAt } from './toc.repository.js';
import * as repository from './toc.repository.js';
import type { StoredToc } from './toc.repository.js';
import {
  isEditableToc,
  hasStanding,
  isWithdrawableToc,
  mayDraft,
  mayWithdrawFor,
  takesCompletionDate,
  tocDetail,
  tocView,
  type TocViewContext,
} from './toc.view.js';

const TOC_SERIES = 'TOC';

export interface TocDependencies extends PopulationSources {
  readonly access: Pick<HandoverAccess, 'require' | 'may'>;
  readonly deciders: Pick<CloseoutDeciders, 'of'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly engine: Pick<WorkflowEngineService, 'get' | 'submit' | 'resubmit' | 'systemWithdraw'>;
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly clock: Clock;
}

type TocChange = Partial<typeof toc.$inferInsert>;

export class TocService {
  constructor(private readonly deps: TocDependencies) {}

  async list(tx: TenantTransaction, caller: HandoverCaller): Promise<TocList> {
    await this.deps.access.require(tx, caller, 'toc:view');
    const context = await this.context(tx, caller);
    const rows = await repository.listTocs(tx, TOC_LIST_MAX);
    return { data: rows.map((row) => tocView(row, context)), mayCreate: mayDraft(rows, context) };
  }

  async get(tx: TenantTransaction, caller: HandoverCaller, id: string): Promise<TocDetail> {
    await this.deps.access.require(tx, caller, 'toc:view');
    return this.reread(tx, caller, id);
  }

  async create(
    tx: TenantTransaction,
    caller: HandoverCaller,
    input: CreateToc,
  ): Promise<TocDetail> {
    await this.deps.access.require(tx, caller, 'toc:create');
    const companies = await ProjectCompanies.of(tx, caller.projectId);
    const { orgId, userId, tenantId } = caller.principal;
    const takesOver = await takingOverContractors(tx, companies);
    if (!takesOver(orgId)) throw handoverForbidden();
    this.deps.moneyGuard.checkAll({ conditions: input.conditions ?? undefined });
    // Of two companies creating at once, the second waits and is told, not refused by an index.
    await lockProjectGate(tx, { tenantId, projectId: caller.projectId, mode: 'exclusive' });
    const standing = await repository.listTocs(tx, TOC_LIST_MAX);
    if (hasStanding(standing)) throw tocScopeOverlap();
    const id = randomUUID();
    const { formatted } = await this.deps.numbering.allocateNumber(tx, {
      projectId: caller.projectId,
      series: TOC_SERIES,
    });
    const at = this.deps.clock.now();
    await tx.insert(toc).values({
      id,
      tenantId,
      projectId: caller.projectId,
      ref: formatted,
      status: 'draft',
      requesterOrgId: orgId,
      conditions: input.conditions ?? null,
      createdBy: userId,
      createdAt: at,
      updatedBy: userId,
      updatedAt: at,
    });
    await this.note(tx, caller, 'toc.created', id);
    return this.reread(tx, caller, id);
  }

  async update(
    tx: TenantTransaction,
    caller: HandoverCaller,
    id: string,
    input: { readonly change: UpdateToc; readonly expectedRowVersion: number },
  ): Promise<TocDetail> {
    const { change, expectedRowVersion } = input;
    const row = await this.locked(tx, caller, id);
    if (row.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion, row.rowVersion);
    }
    const dated = 'completionDate' in change;
    const values = dated
      ? await this.completion(tx, caller, row, change.completionDate)
      : await this.conditions(tx, caller, row, change.conditions);
    await this.write(tx, caller, row, values);
    await this.note(tx, caller, dated ? 'toc.completion_recorded' : 'toc.edited', id, {
      ...(dated ? { from: row.completionDate, to: change.completionDate } : {}),
    });
    return this.reread(tx, caller, id);
  }

  /** The gate passes, the issuer is known, and the approval starts. Nothing changes otherwise. */
  async request(tx: TenantTransaction, caller: HandoverCaller, id: string): Promise<TocDetail> {
    const row = await this.locked(tx, caller, id);
    await this.deps.access.require(tx, caller, 'toc:submit');
    if (caller.principal.orgId !== row.requesterOrgId) throw handoverForbidden();
    if (!isEditableToc(row)) throw tocNotEditable();
    const companies = await ProjectCompanies.of(tx, caller.projectId);
    // The contract may have been recorded, or changed, since the draft was made.
    const takesOver = await takingOverContractors(tx, companies);
    if (!takesOver(row.requesterOrgId)) throw handoverForbidden();
    const refusal = firstRefusal(await gateInputs(tx, this.deps, caller.projectId));
    if (refusal !== null) throw gateRefused(refusal);
    const issuer = await issuerOf(tx, companies);
    if (issuer === null) throw tocIssuerNotResolved();
    const consultantOrgId = companies.inspectingConsultant();
    if (consultantOrgId === null) throw noReviewer();

    const parties = {
      issuerKind: issuer.kind,
      issuerOrgId: issuer.organisationId,
      consultantOrgId,
    };
    // The engine reads the certificate while it starts, so the parties are written first.
    await this.write(tx, caller, row, {
      ...parties,
      status: 'requested',
      roundNo: row.roundNo + 1,
      // The consultant dates each round anew.
      completionDate: null,
      completionCorrectedAt: null,
      requestedAt: this.deps.clock.now(),
    });
    await grantTocSigners(tx, this.deps.grants, caller, {
      id,
      exists: row.reviewInstanceId !== null,
      signers: [consultantOrgId, issuer.organisationId, ...companies.developers()],
    });
    const { state } = await this.start(tx, caller, row, issuer.kind);
    await tx
      .update(toc)
      .set({ reviewInstanceId: state.id, reviewCycle: state.cycle })
      .where(eq(toc.id, id));
    await this.note(tx, caller, 'toc.requested', id, { roundNo: row.roundNo + 1 });
    return this.reread(tx, caller, id);
  }

  async withdraw(tx: TenantTransaction, caller: HandoverCaller, id: string): Promise<TocDetail> {
    const row = await this.locked(tx, caller, id);
    await this.deps.access.require(tx, caller, 'toc:submit');
    const companies = await ProjectCompanies.of(tx, caller.projectId);
    const takesOver = await takingOverContractors(tx, companies);
    if (!mayWithdrawFor(row, caller.principal.orgId, takesOver)) throw handoverForbidden();
    if (!isWithdrawableToc(row, companies)) throw tocNotWithdrawable();
    if (row.reviewInstanceId !== null) {
      await this.deps.engine.systemWithdraw(tx, {
        instanceId: row.reviewInstanceId,
        reasonCode: 'cancelled',
      });
    }
    await this.write(tx, caller, row, { status: 'withdrawn' });
    await this.note(tx, caller, 'toc.withdrawn', id);
    return this.reread(tx, caller, id);
  }

  /** A refused certificate goes round again on the same approval (one chain per record). */
  private async start(
    tx: TenantTransaction,
    caller: HandoverCaller,
    row: StoredToc,
    issuerKind: string,
  ) {
    const actor = {
      userId: caller.principal.userId,
      organisationId: caller.principal.orgId,
      participantId: caller.participantId,
    };
    const round = { actor, factsPublic: { tocId: row.id, issuerKind } };
    if (row.reviewInstanceId !== null) {
      return this.deps.engine.resubmit(tx, { ...round, instanceId: row.reviewInstanceId });
    }
    await ensureTocChain(tx, row.tenantId);
    return this.deps.engine.submit(tx, {
      ...round,
      record: { type: TOC_RECORD_TYPE, id: row.id },
      templateKey: TOC_TEMPLATE_KEY,
    });
  }

  private async conditions(
    tx: TenantTransaction,
    caller: HandoverCaller,
    row: StoredToc,
    conditions: string | null,
  ): Promise<TocChange> {
    await this.deps.access.require(tx, caller, 'toc:create');
    if (caller.principal.orgId !== row.requesterOrgId) throw handoverForbidden();
    if (!isEditableToc(row)) throw tocNotEditable();
    this.deps.moneyGuard.checkAll({ conditions: conditions ?? undefined });
    return { conditions };
  }

  private async completion(
    tx: TenantTransaction,
    caller: HandoverCaller,
    row: StoredToc,
    date: string,
  ): Promise<TocChange> {
    await this.deps.access.require(tx, caller, 'toc:review');
    const companies = await ProjectCompanies.of(tx, caller.projectId);
    if (!mayDate(caller.principal, companies, row)) throw handoverForbidden();
    if (!takesCompletionDate(row)) throw tocNotEditable();
    const now = this.deps.clock.now();
    const problem = completionDateProblem(date, {
      today: dubaiDateOf(now).toString(),
      firstRecordOn: dubaiDateOf(await firstRecordAt(tx, caller.projectId)).toString(),
    });
    if (problem !== null) throw completionDateInvalid(problem);
    // After the recommendation a changed date is a correction: shown, and told to who certifies.
    const corrects = row.status === 'recommended' && date !== row.completionDate;
    if (!corrects) return { completionDate: date };
    await emitCompletionCorrected(this.deps.outbox, tx, caller, row);
    return { completionDate: date, completionCorrectedAt: now };
  }

  /** Locked first: of two writers, the second waits and then sees what the first did. */
  private async locked(
    tx: TenantTransaction,
    caller: HandoverCaller,
    id: string,
  ): Promise<StoredToc> {
    await this.deps.access.require(tx, caller, 'toc:view');
    const row = await repository.findToc(tx, id, { lock: true });
    if (row === undefined) throw handoverNotFound();
    return row;
  }

  private async write(
    tx: TenantTransaction,
    caller: HandoverCaller,
    row: StoredToc,
    values: TocChange,
  ): Promise<void> {
    await tx
      .update(toc)
      .set({
        ...values,
        rowVersion: row.rowVersion + 1,
        updatedBy: caller.principal.userId,
        updatedAt: this.deps.clock.now(),
      })
      .where(eq(toc.id, row.id));
  }

  private note(
    tx: TenantTransaction,
    caller: HandoverCaller,
    action: string,
    id: string,
    detail?: Readonly<Record<string, unknown>>,
  ): Promise<unknown> {
    const record = { type: TOC_RECORD_TYPE, id };
    return noteHandover(this.deps.audit, tx, caller, action, record, detail);
  }

  private async context(tx: TenantTransaction, caller: HandoverCaller): Promise<TocViewContext> {
    const companies = await ProjectCompanies.of(tx, caller.projectId);
    const takesOver = await takingOverContractors(tx, companies);
    const { access, deciders } = this.deps;
    return { caller, companies, takesOver, access, deciders };
  }

  private async reread(
    tx: TenantTransaction,
    caller: HandoverCaller,
    id: string,
  ): Promise<TocDetail> {
    const row = await repository.findToc(tx, id);
    if (row === undefined) throw handoverNotFound();
    return tocDetail(tx, this.deps.engine, row, await this.context(tx, caller));
  }
}
