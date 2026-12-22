import type { PinoLogger } from 'nestjs-pino';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { Database } from '../../platform/database/database.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  type AddPersonRequest,
  type ChangePersonRequest,
  type EndPersonRequest,
  type ListPeopleQuery,
  type ListTradesQuery,
  type RosterEntry,
  type RosterPerson,
  type Trade,
  tradeCodeSchema,
} from './roster.contract.js';
import { takesOffSite } from './roster.on-site.js';
import { decodeRosterCursor, encodeRosterCursor } from './roster.cursor.js';
import { refusedAsRosterError, ROSTER_ERROR_REASONS, RosterError } from './roster.errors.js';
import type { AssignmentChanges, RosterRepository } from './roster.repository.js';

export interface RosterCaller {
  readonly tenantId: string;
  readonly userId: string;
  /** The organisation the caller acts for: the only holder it can read or write. */
  readonly orgId: string;
}

export interface PeoplePage {
  readonly items: readonly RosterPerson[];
  readonly nextCursor: string | null;
}

/** The scope every roster statement runs in. */
export const rosterScope = (caller: RosterCaller, projectId: string): RequestScope => ({
  tenantId: caller.tenantId,
  projectId,
  partyOrgId: caller.orgId,
});

/**
 * The people an organisation holds on a project. Row security limits every row to that holder, and
 * the holder triggers refuse a wrong one; nothing here widens either. Names appear in no log line
 * and no audit event.
 */
export class RosterService {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly repository: RosterRepository,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly logger: Pick<PinoLogger, 'info'>,
  ) {}

  async list(
    caller: RosterCaller,
    projectId: string,
    { cursor, limit, ...filters }: ListPeopleQuery,
  ): Promise<PeoplePage> {
    const after = cursor === undefined ? undefined : decodeRosterCursor(cursor);
    const rows = await this.database.withScope(rosterScope(caller, projectId), (tx) =>
      // One extra row tells whether another page exists.
      this.repository.listPeople(tx, projectId, {
        ...filters,
        limit: limit + 1,
        ...(after === undefined ? {} : { after }),
      }),
    );
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    return {
      items,
      nextCursor: rows.length > limit && last !== undefined ? encodeRosterCursor(last.id) : null,
    };
  }

  /** Runs inside the caller's idempotent transaction, already in `rosterScope`. */
  async addIn(
    tx: TenantTransaction,
    caller: RosterCaller,
    projectId: string,
    input: AddPersonRequest,
  ): Promise<RosterEntry> {
    const tradeId = await this.requireTrade(tx, input.tradeCode);
    const entry = await refusedAsRosterError(async () => {
      const holding = { tenantId: caller.tenantId, ownerOrgId: caller.orgId };
      const { employerOrgId, workerId } = await this.workerFor(tx, caller, input);
      const id = await this.repository.insertAssignment(tx, {
        ...holding,
        employerOrgId,
        workerId,
        projectId,
        tradeId,
        fromDate: input.fromDate,
        toDate: input.toDate ?? null,
        status: input.status,
        createdBy: caller.userId,
        updatedBy: caller.userId,
      });
      return this.requireEntry(tx, projectId, id);
    });
    await this.record(tx, caller, 'roster.person.added', entry);
    return entry;
  }

  async change(
    caller: RosterCaller,
    projectId: string,
    projectPersonId: string,
    ifMatch: number,
    input: ChangePersonRequest,
  ): Promise<RosterEntry> {
    const entry = await this.database.withScope(rosterScope(caller, projectId), async (tx) => {
      const { tradeCode, ...fields } = input;
      const current = await this.requireOpen(tx, projectId, projectPersonId, ifMatch);
      if (takesOffSite(current, input, dubaiDateOf(new Date()))) {
        throw new RosterError(ROSTER_ERROR_REASONS.endNeedsOffboard);
      }
      const changes: AssignmentChanges = {
        ...fields,
        ...(tradeCode === undefined ? {} : { tradeId: await this.requireTrade(tx, tradeCode) }),
      };
      const next = await this.apply(tx, caller, projectId, projectPersonId, ifMatch, changes);
      await this.record(tx, caller, 'roster.person.changed', next);
      return next;
    });
    this.logger.info(
      { projectId, projectPersonId, status: entry.status, actorUserId: caller.userId },
      'Roster assignment changed',
    );
    return entry;
  }

  /** The person has left the site. Runs inside the caller's idempotent transaction. */
  async endIn(
    tx: TenantTransaction,
    caller: RosterCaller,
    projectId: string,
    projectPersonId: string,
    ifMatch: number,
    { toDate }: EndPersonRequest,
  ): Promise<RosterEntry> {
    // Ending takes the person out of the counts at once, so the day cannot lie ahead.
    if (toDate > dubaiDateOf(new Date())) {
      throw new RosterError(ROSTER_ERROR_REASONS.endInFuture);
    }
    await this.requireOpen(tx, projectId, projectPersonId, ifMatch);
    const entry = await this.apply(tx, caller, projectId, projectPersonId, ifMatch, {
      status: 'ended',
      toDate,
    });
    await this.record(tx, caller, 'roster.person.ended', entry);
    return entry;
  }

  async listTrades(
    caller: RosterCaller,
    projectId: string,
    { cursor, limit }: ListTradesQuery,
  ): Promise<{ items: Trade[]; nextCursor: string | null }> {
    const after = cursor === undefined ? undefined : decodeRosterCursor(cursor, tradeCodeSchema);
    const rows = await this.database.withScope(rosterScope(caller, projectId), (tx) =>
      this.repository.listTrades(tx, {
        limit: limit + 1,
        ...(after === undefined ? {} : { after }),
      }),
    );
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    return {
      items,
      nextCursor: rows.length > limit && last !== undefined ? encodeRosterCursor(last.code) : null,
    };
  }

  /** The assignment as the caller last read it, and not yet ended. */
  private async requireOpen(
    tx: TenantTransaction,
    projectId: string,
    projectPersonId: string,
    ifMatch: number,
  ): Promise<RosterEntry> {
    const current = await this.requireEntry(tx, projectId, projectPersonId);
    if (current.rowVersion !== ifMatch) {
      throw new RosterError(ROSTER_ERROR_REASONS.staleVersion);
    }
    if (current.status === 'ended') {
      throw new RosterError(ROSTER_ERROR_REASONS.assignmentEnded);
    }
    return current;
  }

  private async apply(
    tx: TenantTransaction,
    caller: RosterCaller,
    projectId: string,
    projectPersonId: string,
    ifMatch: number,
    changes: AssignmentChanges,
  ): Promise<RosterEntry> {
    const changed = await refusedAsRosterError(() =>
      this.repository.updateAssignment(tx, projectPersonId, ifMatch, {
        ...changes,
        updatedBy: caller.userId,
      }),
    );
    if (!changed) throw new RosterError(ROSTER_ERROR_REASONS.staleVersion);
    return this.requireEntry(tx, projectId, projectPersonId);
  }

  private async workerFor(
    tx: TenantTransaction,
    caller: RosterCaller,
    input: AddPersonRequest,
  ): Promise<{ employerOrgId: string; workerId: string }> {
    if ('workerId' in input) {
      const employerOrgId = await this.repository.findWorkerEmployer(tx, input.workerId);
      if (employerOrgId === null) throw new RosterError(ROSTER_ERROR_REASONS.workerUnknown);
      return { employerOrgId, workerId: input.workerId };
    }
    const employerOrgId = input.employerOrganisationId ?? caller.orgId;
    const workerId = await this.repository.insertWorker(tx, {
      tenantId: caller.tenantId,
      ownerOrgId: caller.orgId,
      employerOrgId,
      fullName: input.fullName,
      createdBy: caller.userId,
      updatedBy: caller.userId,
    });
    return { employerOrgId, workerId };
  }

  private async requireTrade(tx: TenantTransaction, code: string): Promise<string> {
    const tradeId = await this.repository.findTradeId(tx, code);
    if (tradeId === null) throw new RosterError(ROSTER_ERROR_REASONS.tradeUnknown);
    return tradeId;
  }

  private async requireEntry(
    tx: TenantTransaction,
    projectId: string,
    projectPersonId: string,
  ): Promise<RosterEntry> {
    const entry = await this.repository.findEntry(tx, projectId, projectPersonId);
    if (entry === null) throw new RosterError(ROSTER_ERROR_REASONS.personNotFound);
    return entry;
  }

  /** Ids, dates and codes only: `after` is hashed by the writer, and never holds a name. */
  private async record(
    tx: TenantTransaction,
    caller: RosterCaller,
    action: string,
    entry: RosterEntry,
  ): Promise<void> {
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType: 'project_person',
      recordId: entry.id,
      after: { ...entry, holderOrgId: caller.orgId },
    });
  }
}
