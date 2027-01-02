import type { Permission } from '@pm/policy';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import type { StageLock } from './tendering.repository.js';
import type { TenderAccess } from './tendering.access.js';
import {
  deadlinesOutOfOrder,
  employerInvalid,
  parentContractInvalid,
  tenderForbidden,
  tenderNotDraft,
  tenderNotFound,
  titleRequired,
} from './tendering.errors.js';
import { KIND_RULES } from './tendering.kind-rules.js';
import type {
  NewTender,
  Tender,
  TenderCaller,
  TenderChange,
  TenderIssueChange,
  TenderKind,
} from './tendering.model.js';
import type { TenderPosition, TenderRepository } from './tendering.repository.js';

export interface TenderPage {
  readonly items: readonly Tender[];
  readonly next: TenderPosition | null;
}

export interface TenderServiceDependencies {
  readonly repository: TenderRepository;
  readonly access: TenderAccess;
  readonly moneyGuard: MoneyGuard;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly logger: Pick<PinoLogger, 'info'>;
}

/**
 * The headers of tenders: a main contractor's subcontract tender and the owner's main-contract and
 * MEP tenders (design `docs/design/tender.md`, slice T-1). Every method runs in the caller's scoped transaction. No event is raised: nothing may
 * learn of a draft, and `tender.*` events reach tender members only.
 */
export class TenderService {
  constructor(private readonly deps: TenderServiceDependencies) {}

  async list(
    tx: TenantTransaction,
    caller: TenderCaller,
    filter: { after?: TenderPosition | undefined; limit: number },
  ): Promise<TenderPage> {
    this.deps.access.require(caller, 'tender_package:view');
    const rows = await this.deps.repository.list(tx, caller, filter);
    const items = rows.slice(0, filter.limit);
    const last = items.at(-1);
    return {
      items,
      next:
        rows.length > filter.limit && last !== undefined
          ? { createdAt: last.createdAt, id: last.id }
          : null,
    };
  }

  async get(tx: TenantTransaction, caller: TenderCaller, id: string): Promise<Tender> {
    return this.requireReadable(tx, caller, id, 'tender_package:view');
  }

  /** Also asked before a stored answer is replayed. */
  async assertMayCreate(
    tx: TenantTransaction,
    caller: TenderCaller,
    kind: TenderKind,
  ): Promise<void> {
    this.deps.access.require(caller, 'tender_package:create');
    const runs = await this.deps.repository.isActiveParty(
      tx,
      caller.projectId,
      caller.participantId,
      KIND_RULES[kind].runner,
    );
    if (!runs) throw tenderForbidden();
  }

  async create(tx: TenantTransaction, caller: TenderCaller, input: NewTender): Promise<Tender> {
    await this.assertMayCreate(tx, caller, input.kind);
    await this.deps.access.requireStage(tx, caller, 'tender_package:create', input.kind);
    this.checkText(input);
    const { repository, clock } = this.deps;
    const { principal, projectId } = caller;
    const references = await this.references(tx, caller, input);
    const now = clock.now();
    const id = await repository.insert(tx, {
      tenantId: principal.tenantId,
      projectId,
      kind: input.kind,
      ...references,
      titleEn: input.titleEn ?? null,
      titleAr: input.titleAr ?? null,
      scopeLabel: input.scopeLabel ?? null,
      createdBy: principal.userId,
      updatedBy: principal.userId,
      createdAt: now,
      updatedAt: now,
    });
    return this.record(tx, caller, 'tender.drafted', id);
  }

  async change(
    tx: TenantTransaction,
    caller: TenderCaller,
    id: string,
    { expectedRowVersion, ...change }: TenderChange & { expectedRowVersion: number },
  ): Promise<Tender> {
    const before = await this.requireEditable(tx, caller, id);
    this.checkText(change);
    const merged = { ...before, ...definedOnly(change) };
    if (merged.titleEn === null && merged.titleAr === null) throw titleRequired();
    const { clarificationDeadline: questions, bidDeadline: bids } = merged;
    if (questions !== null && bids !== null && questions > bids) throw deadlinesOutOfOrder();
    return this.write(tx, caller, id, {
      expectedRowVersion,
      change: definedOnly(change),
      action: 'tender.draft_changed',
      changedFields: Object.keys(definedOnly(change)),
    });
  }

  /**
   * The draft the caller may change now: `404`, `403`, `422 TENDER_NOT_DRAFT` or
   * `422 STAGE_GATE_CLOSED` otherwise. A caller that will move the stage asks for its lock now.
   *
   * Every writer passes here, and this is where the locks are taken, always in one order: the
   * tender's row (held to the end, so that no write crosses an issue), then the project's stage.
   * Two writers that took them the other way round would deadlock. A tender the caller is not on
   * is not found and not locked.
   */
  async requireEditable(
    tx: TenantTransaction,
    caller: TenderCaller,
    id: string,
    permission: Permission = 'tender_package:edit',
    lock: StageLock = 'share',
  ): Promise<Tender> {
    await this.deps.repository.lock(tx, id);
    const tender = await this.requireReadable(tx, caller, id, permission);
    if (tender.status !== 'draft') throw tenderNotDraft();
    await this.deps.access.requireStage(tx, caller, permission, tender.kind, lock);
    return tender;
  }

  /**
   * For a write to a tender past its draft: the tender's row held until the transaction ends, the
   * caller allowed, and the project's stage open to the write.
   */
  async holdForWrite(
    tx: TenantTransaction,
    caller: TenderCaller,
    id: string,
    permission: Permission,
  ): Promise<Tender> {
    await this.deps.repository.lock(tx, id);
    const tender = await this.requireReadable(tx, caller, id, permission);
    await this.deps.access.requireStage(tx, caller, permission, tender.kind);
    return tender;
  }

  /** The tender the caller is on and may `permission`: `404` or `403` otherwise. */
  async requireReadable(
    tx: TenantTransaction,
    caller: TenderCaller,
    id: string,
    permission: Permission,
  ): Promise<Tender> {
    const tender = await this.requireTender(tx, caller, id);
    this.deps.access.require(caller, permission, id);
    return tender;
  }

  /**
   * Moves the tender's version on, which also locks its row until the transaction ends, so that
   * whatever the caller writes after it cannot interleave with another writer. Then audits.
   */
  async write(
    tx: TenantTransaction,
    caller: TenderCaller,
    id: string,
    {
      expectedRowVersion,
      change = {},
      action,
      changedFields,
    }: {
      readonly expectedRowVersion: number;
      readonly change?: TenderChange | TenderIssueChange;
      readonly action: 'tender.draft_changed' | 'tender.package_changed' | 'tender.issued';
      readonly changedFields: readonly string[];
    },
  ): Promise<Tender> {
    await this.deps.repository.update(tx, id, expectedRowVersion, {
      ...change,
      updatedBy: caller.principal.userId,
      updatedAt: this.deps.clock.now(),
    });
    return this.record(tx, caller, action, id, changedFields);
  }

  /**
   * For a change that carries no `If-Match`, such as an invitation: the version still moves, so an
   * issue made with the version read before it is refused. Call it before writing the change.
   */
  async touchDraft(tx: TenantTransaction, caller: TenderCaller, id: string): Promise<void> {
    const moved = await this.deps.repository.touchDraft(tx, id, {
      updatedBy: caller.principal.userId,
      updatedAt: this.deps.clock.now(),
    });
    if (!moved) throw tenderNotDraft();
  }

  /** What the new tender points at, checked: a contract of the caller's, or the developer. */
  private async references(tx: TenantTransaction, caller: TenderCaller, input: NewTender) {
    const { repository } = this.deps;
    const { projectId, participantId } = caller;
    if (input.kind === 'subcontract') {
      const { parentContractId } = input;
      if (!(await repository.isOwnMainContract(tx, projectId, parentContractId, participantId))) {
        throw parentContractInvalid();
      }
      return { parentContractId, employerParticipantId: null };
    }
    const { employerParticipantId } = input;
    if (!(await repository.isActiveParty(tx, projectId, employerParticipantId, 'developer'))) {
      throw employerInvalid();
    }
    return { parentContractId: null, employerParticipantId };
  }

  private async requireTender(
    tx: TenantTransaction,
    caller: TenderCaller,
    id: string,
  ): Promise<Tender> {
    const tender = await this.deps.repository.findById(tx, caller.projectId, id);
    if (tender === null) throw tenderNotFound();
    return tender;
  }

  private checkText({ titleEn, titleAr, scopeLabel }: TenderChange): void {
    this.deps.moneyGuard.checkAll({
      titleEn: titleEn ?? undefined,
      titleAr: titleAr ?? undefined,
      scopeLabel: scopeLabel ?? undefined,
    });
  }

  /**
   * Audits the write and returns the tender as stored. Titles and scope labels never go into an
   * audit entry or a log line (design 8.4): the entry names the changed fields only.
   */
  private async record(
    tx: TenantTransaction,
    { principal, projectId }: TenderCaller,
    action: 'tender.drafted' | 'tender.draft_changed' | 'tender.package_changed' | 'tender.issued',
    id: string,
    changedFields: readonly string[] = [],
  ): Promise<Tender> {
    const tender = await this.deps.repository.findById(tx, projectId, id);
    if (tender === null) throw new Error('A written tender could not be read back.');
    const { kind, status, rowVersion } = tender;
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action,
      recordType: 'tender',
      recordId: id,
      after: { kind, status, rowVersion, changedFields: [...changedFields].sort() },
    });
    this.deps.logger.info({ projectId, tenderId: id, action }, 'Tender saved');
    return tender;
  }
}

type Defined<T> = { [K in keyof T]?: Exclude<T[K], undefined> };

/** The fields the request named; `null` stays, because it clears the column. */
function definedOnly(change: TenderChange): Defined<TenderChange> {
  return Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined));
}
