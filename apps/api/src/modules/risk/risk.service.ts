/**
 * The risk register (`docs/design/commercial.md`). Row security decides which risks a company sees;
 * only the owning company changes or shares one. Nothing here reads or writes a cost: that is
 * `risk-cost.service.ts`, and nothing of it comes back here.
 */
import { randomUUID } from 'node:crypto';
import type {
  CloseRisk,
  CreateRisk,
  RiskDetail,
  RiskList,
  ShareRisk,
  UpdateRisk,
} from '@pm/contracts';
import { RISK_LIST_MAX } from '@pm/contracts';
import { eq } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import { StaleVersionError } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import { risk, RISK_RECORD_TYPE } from './persistence/schema.js';
import type { RiskCaller, RiskDecisions } from './risk.decisions.js';
import { describeRisk } from './risk.describe.js';
import {
  riskClosed,
  riskForbidden,
  riskNotFound,
  riskShareCompanyInvalid,
  riskStateUnchanged,
} from './risk.errors.js';
import * as repository from './risk.repository.js';
import type { StoredRisk } from './risk.repository.js';

export interface RiskDependencies {
  readonly decisions: Pick<RiskDecisions, 'require' | 'may'>;
  readonly grants: Pick<RecordGrantService, 'grant' | 'revoke'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly clock: Clock;
}

export class RiskService {
  constructor(private readonly deps: RiskDependencies) {}

  async list(tx: TenantTransaction, caller: RiskCaller): Promise<RiskList> {
    await this.deps.decisions.require(tx, caller, 'risk:view');
    const orgId = caller.principal.orgId;
    // One more than the list holds, to say when it is cut.
    const rows = await repository.listRisks(tx, RISK_LIST_MAX + 1);
    const shown = rows.slice(0, RISK_LIST_MAX);
    const companies = await repository.companiesById(
      tx,
      shown.map((row) => row.ownerOrgId),
    );
    return {
      items: shown.map((row) => describeRisk(row, companies, orgId)),
      truncated: rows.length > RISK_LIST_MAX,
      canCreate: this.deps.decisions.may(caller, 'risk:create'),
      shareableCompanies: this.deps.decisions.may(caller, 'risk:edit')
        ? await repository.shareableCompanies(tx, caller.projectId, orgId)
        : [],
    };
  }

  async get(tx: TenantTransaction, caller: RiskCaller, riskId: string): Promise<RiskDetail> {
    await this.deps.decisions.require(tx, caller, 'risk:view');
    const stored = await repository.findRisk(tx, riskId);
    if (stored === undefined) throw riskNotFound();
    return this.detail(tx, caller, stored);
  }

  async create(tx: TenantTransaction, caller: RiskCaller, input: CreateRisk): Promise<RiskDetail> {
    await this.deps.decisions.require(tx, caller, 'risk:create');
    this.guardText(input);
    const { orgId, tenantId, userId } = caller.principal;
    const riskNo = await repository.nextRiskNumber(tx, caller.projectId, orgId);
    const id = randomUUID();
    // Without `returning`: the row is not readable until its originator grant exists.
    await tx.insert(risk).values({
      id,
      tenantId,
      projectId: caller.projectId,
      ownerOrgId: orgId,
      riskNo,
      ...editable(input),
      createdBy: userId,
    });
    await this.deps.grants.grant(
      tx,
      { userId },
      { recordType: RISK_RECORD_TYPE, recordId: id, orgId, grantRole: 'originator' },
    );
    await this.note(tx, caller, 'risk.created', id);
    return this.reread(tx, caller, id);
  }

  async update(
    tx: TenantTransaction,
    caller: RiskCaller,
    riskId: string,
    input: UpdateRisk,
    expectedRowVersion: number,
  ): Promise<RiskDetail> {
    const stored = await this.own(tx, caller, riskId, 'risk:edit', expectedRowVersion);
    if (stored.status === 'closed') throw riskClosed();
    this.guardText(input);
    await this.write(tx, riskId, editable(input));
    await this.note(tx, caller, 'risk.changed', riskId);
    return this.reread(tx, caller, riskId);
  }

  async close(
    tx: TenantTransaction,
    caller: RiskCaller,
    riskId: string,
    input: CloseRisk,
    expectedRowVersion: number,
  ): Promise<RiskDetail> {
    const stored = await this.own(tx, caller, riskId, 'risk:close', expectedRowVersion);
    if (stored.status === 'closed') throw riskStateUnchanged();
    this.deps.moneyGuard.checkAll({ note: input.note });
    await this.write(tx, riskId, {
      status: 'closed',
      closedOn: dubaiDateOf(this.deps.clock.now()),
      closeNote: input.note,
    });
    await this.note(tx, caller, 'risk.closed', riskId);
    return this.reread(tx, caller, riskId);
  }

  async reopen(
    tx: TenantTransaction,
    caller: RiskCaller,
    riskId: string,
    expectedRowVersion: number,
  ): Promise<RiskDetail> {
    const stored = await this.own(tx, caller, riskId, 'risk:close', expectedRowVersion);
    if (stored.status === 'open') throw riskStateUnchanged();
    await this.write(tx, riskId, { status: 'open', closedOn: null, closeNote: null });
    await this.note(tx, caller, 'risk.reopened', riskId);
    return this.reread(tx, caller, riskId);
  }

  async share(
    tx: TenantTransaction,
    caller: RiskCaller,
    riskId: string,
    input: ShareRisk,
  ): Promise<RiskDetail> {
    await this.own(tx, caller, riskId, 'risk:edit');
    const { orgId, userId } = caller.principal;
    const wanted = new Set(input.organisationIds);
    const held = new Set(await repository.sharedOrgIds(tx, riskId));
    const allowed = new Set(
      (await repository.shareableCompanies(tx, caller.projectId, orgId)).map(
        (company) => company.organisationId,
      ),
    );
    // A company that has since left keeps its grant until it is taken away: only new ones are checked.
    if ([...wanted].some((id) => !held.has(id) && !allowed.has(id)))
      throw riskShareCompanyInvalid();
    const record = { recordType: RISK_RECORD_TYPE, recordId: riskId };
    for (const id of wanted) {
      if (!held.has(id)) {
        await this.deps.grants.grant(tx, { userId }, { ...record, orgId: id, grantRole: 'copy' });
      }
    }
    for (const id of held) {
      if (!wanted.has(id)) await this.deps.grants.revoke(tx, { userId }, { ...record, orgId: id });
    }
    return this.reread(tx, caller, riskId);
  }

  /** The risk, locked, for a change by its own company: `404` unseen, `403` another company's. */
  private async own(
    tx: TenantTransaction,
    caller: RiskCaller,
    riskId: string,
    permission: 'risk:edit' | 'risk:close',
    expectedRowVersion?: number,
  ): Promise<StoredRisk> {
    await this.deps.decisions.require(tx, caller, 'risk:view');
    const seen = await repository.findRisk(tx, riskId);
    if (seen === undefined) throw riskNotFound();
    // Before the lock: a company that only reads may not even take it.
    if (seen.ownerOrgId !== caller.principal.orgId) throw riskForbidden();
    await this.deps.decisions.require(tx, caller, permission);
    const locked = await repository.findRisk(tx, riskId, { lock: true });
    if (locked === undefined) throw riskNotFound();
    if (expectedRowVersion !== undefined && locked.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion, locked.rowVersion);
    }
    return locked;
  }

  private async write(
    tx: TenantTransaction,
    riskId: string,
    values: Partial<typeof risk.$inferInsert>,
  ): Promise<void> {
    await tx
      .update(risk)
      .set({ ...values, updatedAt: this.deps.clock.now() })
      .where(eq(risk.id, riskId));
  }

  private async reread(
    tx: TenantTransaction,
    caller: RiskCaller,
    riskId: string,
  ): Promise<RiskDetail> {
    const stored = await repository.findRisk(tx, riskId);
    if (stored === undefined) throw riskNotFound();
    return this.detail(tx, caller, stored);
  }

  private async detail(
    tx: TenantTransaction,
    caller: RiskCaller,
    stored: StoredRisk,
  ): Promise<RiskDetail> {
    const own = stored.ownerOrgId === caller.principal.orgId;
    const shared = own ? await repository.sharedOrgIds(tx, stored.id) : [];
    const companies = await repository.companiesById(tx, [stored.ownerOrgId, ...shared]);
    return {
      ...describeRisk(stored, companies, caller.principal.orgId),
      description: stored.description,
      mitigation: stored.mitigation,
      closeNote: stored.closeNote,
      sharedWith: shared
        .flatMap((id) => companies.get(id) ?? [])
        .toSorted((a, b) => a.organisationName.localeCompare(b.organisationName)),
      canEdit: own && this.deps.decisions.may(caller, 'risk:edit'),
      canClose: own && this.deps.decisions.may(caller, 'risk:close'),
    };
  }

  /** A risk is read by companies that may not see money: no shared text states an amount. */
  private guardText(input: CreateRisk): void {
    this.deps.moneyGuard.checkAll({
      title: input.title,
      description: input.description,
      mitigation: input.mitigation,
    });
  }

  private note(
    tx: TenantTransaction,
    caller: RiskCaller,
    action: string,
    riskId: string,
  ): Promise<unknown> {
    return this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action,
      recordType: RISK_RECORD_TYPE,
      recordId: riskId,
      after: { projectId: caller.projectId, participantId: caller.participantId },
    });
  }
}

/** The columns the owner types. A field left out is cleared. */
function editable(input: CreateRisk) {
  return {
    title: input.title,
    category: input.category,
    probability: input.probability,
    impact: input.impact,
    description: input.description ?? null,
    mitigation: input.mitigation ?? null,
    reviewOn: input.reviewOn ?? null,
  };
}
