/**
 * What an incident costs (design `04-hse-incidents.md` §3.9, L-039). The two money parties of a
 * contract read and write its entries; everybody else, another contractor among them, is told there
 * is nothing here. It needs no right to read the incident: a project manager holds the costs and
 * not the incident. The note of a medical cost stays with the company that holds the incident.
 */
import {
  type AddIncidentCost,
  type ChangeIncidentCost,
  containsPersonalIdentifier,
  type IncidentCost,
  type IncidentCostList,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import { randomUUID } from 'node:crypto';
import type { AuditWriter } from '../../../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../../../platform/calendar/civil-date.js';
import {
  assertRowVersionMatches,
  StaleVersionError,
} from '../../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../../platform/events/clock.js';
import {
  contractParties,
  contractsForParticipant,
  MONEY_SIDE_ROLES,
} from '../../../contracts/index.js';
import { may } from '../../hse.access.js';
import type { Caller } from '../../hse.commands.js';
import { hseForbidden, hseNotFound, referenceInvalid } from '../../hse.errors.js';
import {
  costContractRequired,
  costNoContract,
  costWithdrawn,
  identifierInText,
  stageNotAllowed,
} from '../incident.errors.js';
import type {
  CostedIncident,
  CostRow,
  IncidentCostRepository,
} from './incident.cost.repository.js';

export interface CostDependencies {
  readonly repository: IncidentCostRepository;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

/** The caller, with the company's participant on the project: contracts are held by it. */
export interface CostCaller extends Caller {
  readonly participantId: string | undefined;
}

export interface CostCommand {
  readonly caller: CostCaller;
  readonly incidentId: string;
  readonly entryId: string;
  readonly expectedRowVersion: number;
}

const MEDICAL: IncidentCost['kind'] = 'medical_treatment_cost';

/** `holds`: the reader's company reported the incident, and so holds what is medical about it. */
const viewOf = (row: CostRow, holds: boolean): IncidentCost => ({
  id: row.id,
  contractId: row.contractId,
  bearingOrgId: row.bearingOrgId,
  kind: row.kind as IncidentCost['kind'],
  amountMinor: row.amountMinor,
  currency: row.currency,
  incurredOn: row.incurredOn,
  note: row.kind === MEDICAL && !holds ? null : row.note,
  language: row.language as IncidentCost['language'],
  claimStatus: row.claimStatus as IncidentCost['claimStatus'],
  claimReference: row.claimReference,
  withdrawnAt: row.withdrawnAt?.toISOString() ?? null,
  rowVersion: row.rowVersion,
});

function guardTexts(texts: Record<string, string | null | undefined>): void {
  for (const [field, text] of Object.entries(texts)) {
    if (text && containsPersonalIdentifier(text)) throw identifierInText(field);
  }
}

const holdsRecord = ({ principal }: CostCaller, incident: CostedIncident): boolean =>
  incident.ownerOrgId === principal.orgId;

/** Only the company that holds the incident writes a medical cost, whose note only it reads. */
function assertMayWrite(
  caller: CostCaller,
  incident: CostedIncident,
  ...kinds: readonly string[]
): void {
  if (kinds.includes(MEDICAL) && !holdsRecord(caller, incident)) throw hseForbidden();
}

export class IncidentCostService {
  constructor(private readonly deps: CostDependencies) {}

  async list(
    tx: TenantTransaction,
    caller: CostCaller,
    incidentId: string,
  ): Promise<IncidentCostList> {
    const incident = await this.reached(tx, caller, incidentId, 'incident_cost:view');
    const rows = await this.deps.repository.list(tx, incidentId);
    await this.record(tx, caller, 'incident.costs_viewed', 'incident', incidentId);
    const holds = holdsRecord(caller, incident);
    return { items: rows.map((row) => viewOf(row, holds)) };
  }

  async one(
    tx: TenantTransaction,
    caller: CostCaller,
    incidentId: string,
    entryId: string,
  ): Promise<IncidentCost> {
    const incident = await this.reached(tx, caller, incidentId, 'incident_cost:view');
    return viewOf(await this.row(tx, incidentId, entryId), holdsRecord(caller, incident));
  }

  /** The rights alone: a stored answer is replayed also after the incident moved on. */
  async assertMayAdd(tx: TenantTransaction, caller: CostCaller, incidentId: string): Promise<void> {
    await this.reached(tx, caller, incidentId, 'incident_cost:edit');
  }

  /** The id of the new entry. */
  async add(
    tx: TenantTransaction,
    caller: CostCaller,
    incidentId: string,
    input: AddIncidentCost,
  ): Promise<string> {
    const incident = await this.open(tx, caller, incidentId);
    assertMayWrite(caller, incident, input.kind);
    this.assertIncurred(incident, input.incurredOn);
    guardTexts({ note: input.note, claimReference: input.claimReference });
    const contractId = await this.contractFor(tx, caller, input);
    const { principal, projectId } = caller;
    const now = this.deps.clock.now();
    const id = randomUUID();
    await this.deps.repository.add(tx, {
      id,
      tenantId: principal.tenantId,
      projectId,
      incidentId,
      contractId,
      bearingOrgId: input.bearingOrgId,
      kind: input.kind,
      amountMinor: input.amountMinor,
      currency: input.currency,
      incurredOn: input.incurredOn,
      note: input.note,
      language: input.language,
      claimStatus: input.claimStatus,
      claimReference: input.claimReference ?? null,
      createdBy: principal.userId,
      createdAt: now,
      updatedBy: principal.userId,
      updatedAt: now,
    });
    await this.record(tx, caller, 'incident.cost_recorded', 'incident_cost', id);
    return id;
  }

  async change(
    tx: TenantTransaction,
    command: CostCommand,
    input: ChangeIncidentCost,
  ): Promise<IncidentCost> {
    const { caller, incidentId, entryId, expectedRowVersion } = command;
    const incident = await this.open(tx, caller, incidentId);
    const row = await this.row(tx, incidentId, entryId);
    assertRowVersionMatches(expectedRowVersion, row.rowVersion);
    if (row.withdrawnAt !== null) throw costWithdrawn();
    const now = this.deps.clock.now();
    const { userId } = caller.principal;
    const stamp = { updatedBy: userId, updatedAt: now };
    if (input.withdrawn) {
      await this.save(tx, row, { ...stamp, withdrawnBy: userId, withdrawnAt: now });
      await this.record(tx, caller, 'incident.cost_withdrawn', 'incident_cost', row.id);
    } else {
      assertMayWrite(caller, incident, input.kind, row.kind);
      this.assertIncurred(incident, input.incurredOn);
      guardTexts({ note: input.note, claimReference: input.claimReference });
      const { withdrawn: _, ...fields } = input;
      await this.save(tx, row, { ...fields, ...stamp });
      await this.record(tx, caller, 'incident.cost_changed', 'incident_cost', row.id);
    }
    return viewOf(await this.row(tx, incidentId, entryId), holdsRecord(caller, incident));
  }

  private async save(
    tx: TenantTransaction,
    row: CostRow,
    set: Parameters<IncidentCostRepository['change']>[2],
  ): Promise<void> {
    if (!(await this.deps.repository.change(tx, row, set))) {
      throw new StaleVersionError(row.rowVersion, row.rowVersion + 1);
    }
  }

  /** The incident, for a caller with the right whose company has money to do with its reporter. */
  private async reached(
    tx: TenantTransaction,
    caller: CostCaller,
    incidentId: string,
    permission: Permission,
  ): Promise<CostedIncident> {
    const { principal, projectId, participantId } = caller;
    const incident = await this.deps.repository.incident(tx, projectId, incidentId);
    if (!incident || !participantId || !(await this.dealsWith(tx, caller, incident))) {
      throw hseNotFound();
    }
    const resource = { ownerOrgId: principal.orgId, locationPath: incident.locationPath };
    if (!may(principal, projectId, permission, resource)) throw hseForbidden();
    return incident;
  }

  private async open(
    tx: TenantTransaction,
    caller: CostCaller,
    incidentId: string,
  ): Promise<CostedIncident> {
    const incident = await this.reached(tx, caller, incidentId, 'incident_cost:edit');
    // A closed incident takes costs: an insurer settles long after.
    if (incident.status === 'void') throw stageNotAllowed('The incident is void.');
    return incident;
  }

  /**
   * The reporter, if it is on a contract at all; otherwise a company that shares a contract with
   * the reporter as a money party. Another contractor on its own contract shares none.
   */
  private async dealsWith(
    tx: TenantTransaction,
    { principal, projectId, participantId }: CostCaller,
    incident: CostedIncident,
  ): Promise<boolean> {
    if (participantId === undefined) return false;
    const mine: string[] = [];
    for (const role of MONEY_SIDE_ROLES) {
      const found = await contractsForParticipant(tx, { participantId, role });
      if (found.status === 'one') mine.push(found.contractId);
      if (found.status === 'many') mine.push(...found.contractIds);
    }
    if (incident.ownerOrgId === principal.orgId) return mine.length > 0;
    const theirs = await this.deps.repository.participantsOf(tx, projectId, incident.ownerOrgId);
    for (const contractId of mine) {
      const parties = await contractParties(tx, contractId);
      const shared = parties.some(
        (party) => MONEY_SIDE_ROLES.includes(party.role) && theirs.includes(party.participantId),
      );
      if (shared) return true;
    }
    return false;
  }

  /** The contract the company that bears the cost performs, among those the caller is on. */
  private async contractFor(
    tx: TenantTransaction,
    caller: CostCaller,
    input: AddIncidentCost,
  ): Promise<string> {
    const [bearing] = await this.deps.repository.participantsOf(
      tx,
      caller.projectId,
      input.bearingOrgId,
    );
    if (bearing === undefined) throw referenceInvalid('bearingOrgId');
    const candidates = input.contractId ? [input.contractId] : await this.performedBy(tx, bearing);
    const usable: string[] = [];
    for (const contractId of candidates) {
      const money = (await contractParties(tx, contractId))
        .filter((party) => MONEY_SIDE_ROLES.includes(party.role))
        .map((party) => party.participantId);
      if (money.includes(bearing) && money.includes(caller.participantId ?? '')) {
        usable.push(contractId);
      }
    }
    const [contractId, another] = usable;
    if (contractId === undefined) throw costNoContract();
    if (another !== undefined) throw costContractRequired();
    return contractId;
  }

  private async performedBy(
    tx: TenantTransaction,
    participantId: string,
  ): Promise<readonly string[]> {
    const found = await contractsForParticipant(tx, { participantId, role: 'contractor' });
    if (found.status === 'none') return [];
    return found.status === 'one' ? [found.contractId] : found.contractIds;
  }

  private assertIncurred(incident: CostedIncident, incurredOn: string): void {
    const today = dubaiDateOf(this.deps.clock.now());
    if (incurredOn < dubaiDateOf(incident.occurredAt) || incurredOn > today) {
      throw referenceInvalid('incurredOn');
    }
  }

  private async row(tx: TenantTransaction, incidentId: string, entryId: string): Promise<CostRow> {
    const row = await this.deps.repository.find(tx, incidentId, entryId);
    if (!row) throw hseNotFound();
    return row;
  }

  /** Who did what to which record. Never an amount. */
  private async record(
    tx: TenantTransaction,
    caller: CostCaller,
    action: string,
    recordType: 'incident' | 'incident_cost',
    recordId: string,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action,
      recordType,
      recordId,
    });
  }
}
