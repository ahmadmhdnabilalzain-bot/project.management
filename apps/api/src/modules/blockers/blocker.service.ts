import { randomUUID } from 'node:crypto';
import type { BlockerSummary } from '@pm/contracts';
import { disciplineKey } from '@pm/policy';
import type { BlockerFlow } from './blocker.flow.js';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { InstantPosition } from '../../platform/http/cursor/instant-position.js';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import type { Clock } from '../../platform/events/clock.js';
import type { Outbox } from '../../platform/events/outbox.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import type { NumberingService } from '../../platform/numbering/index.js';
import { BlockerAccess } from './blocker.access.js';
import { BlockerOverviewRepository } from './blocker.overview.repository.js';
import {
  type ActivityBlocker,
  type ActivityQuery,
  MAX_ACTIVITY_ROWS,
  summarise,
} from './blocker.overview.js';
import {
  blockerForbidden,
  blockerNotFound,
  clientIdReused,
  referenceInvalid,
} from './blocker.errors.js';
import type { Blocker, BlockerViewer, RaiseBlocker, RaisedBlocker } from './blocker.model.js';
import { type Parties, partiesOf } from './blocker.parties.js';
import { type Holder, holderOf } from './blocker.routing.js';
import type { ResponsibilityResolver } from '../platform/responsibility/responsibility.port.js';
import type { BlockerFilter, BlockerRepository, SourceKey } from './blocker.repository.js';
import {
  causeOf,
  dubaiDate,
  insertGuarded,
  newRow,
  raiseFingerprint,
  sourceLock,
} from './blocker.rules.js';
import { may, mayAnywhere, type Standing } from './blocker.visibility.js';
import { emitRaised } from './blocker.events.js';
import { Blockers, type BlockerSources } from './blockers.port.js';

const BLOCKER_SERIES = 'BLK';

export interface BlockerPage {
  readonly items: readonly Blocker[];
  readonly next: InstantPosition | null;
}

export interface BlockerServiceDependencies {
  readonly repository: BlockerRepository;
  readonly sources: BlockerSources;
  readonly holders: ResponsibilityResolver;
  readonly numbering: NumberingService;
  readonly moneyGuard: MoneyGuard;
  readonly audit: AuditWriter;
  readonly outbox: Outbox;
  readonly flow: Pick<BlockerFlow, 'start'>;
  readonly clock: Clock;
  readonly logger: Pick<PinoLogger, 'info'>;
}

/**
 * The blocker register (design `docs/design/blocker-register.md`). Every method runs in the
 * caller's scoped transaction and applies the viewer's permission and party reach.
 */
/** What a count is asked about: the register's filters, on one date (today when not given). */
export type SummaryQuestion = Omit<BlockerFilter, 'limit' | 'after' | 'status' | 'lateOn'> & {
  readonly asOf?: string | undefined;
};

export class BlockerService extends Blockers {
  private readonly access: BlockerAccess;
  private readonly overview = new BlockerOverviewRepository();

  constructor(private readonly deps: BlockerServiceDependencies) {
    super();
    this.access = new BlockerAccess(deps.repository);
  }

  async raise(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    input: RaiseBlocker,
  ): Promise<RaisedBlocker> {
    const standing = await this.assertMayRaise(tx, viewer);
    // Before the reference checks: a location removed since must not lose a saved blocker.
    const replay = await this.replayed(tx, viewer, input);
    if (replay !== null) return replay;
    const path = await this.checkPermissionToRaise(tx, viewer, standing, input);
    this.deps.moneyGuard.checkAll({
      titleEn: input.titleEn,
      titleAr: input.titleAr,
      description: input.description,
    });
    this.checkNeededBy(input.neededBy);
    const declared = await this.disciplineOf(tx, viewer, input, path);
    const discipline = declared === null ? null : disciplineKey(declared);
    // A repeat from the same source answers with its blocker, whatever the matrix says now.
    if (input.blockingOrgId === undefined) {
      const earlier = await this.converged(tx, viewer, standing, input);
      if (earlier !== null) return earlier;
    }
    const holder = await holderOf(this.deps.holders, tx, viewer, input);
    const { blockingOrgId } = holder;
    const converged = await this.converged(tx, viewer, standing, { ...input, blockingOrgId });
    if (converged !== null) return converged;
    const parties = await partiesOf(this.deps.repository, tx, viewer, {
      blockedOrgId: input.blockedOrgId,
      blockingOrgId,
    });
    // As the directory offers them: a company that does not oversee the project names no
    // record-only one. A holder the responsibility matrix found was not named by the caller.
    if (input.blockingOrgId !== undefined && !standing.oversees && parties.proxyOrgId !== null) {
      throw referenceInvalid('blockingOrgId');
    }
    return this.create(tx, viewer, input, { ...parties, discipline, holder });
  }

  /** May this caller raise at all. Also asked before a stored answer is replayed. */
  async assertMayRaise(tx: TenantTransaction, viewer: BlockerViewer): Promise<Standing> {
    const standing = await this.access.requireStanding(tx, viewer);
    // A suspended organisation writes nothing, and a replay is a retry of a write.
    if (!standing.active) throw blockerForbidden();
    if (!mayAnywhere(viewer, 'blocker:create')) throw blockerForbidden();
    return standing;
  }

  async canView(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    blockerIds: readonly string[],
  ): Promise<readonly string[]> {
    const standing = await this.access.standing(tx, viewer);
    if (standing === null) return [];
    const visibility = await this.access.visibilityFor(tx, viewer, standing);
    return this.deps.repository.visibleIds(tx, viewer.projectId, visibility, blockerIds);
  }

  async list(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    filter: Omit<BlockerFilter, 'lateOn'> & { readonly late?: boolean | undefined },
  ): Promise<BlockerPage> {
    const { visibility } = await this.access.authorise(tx, viewer);
    const { late, ...rest } = filter;
    const rows = await this.deps.repository.list(tx, viewer.projectId, visibility, {
      ...rest,
      lateOn: late === true ? dubaiDate(this.deps.clock.now()) : undefined,
    });
    const items = rows.slice(0, filter.limit).map(({ cursorAt: _, ...blocker }) => blocker);
    const last = rows[items.length - 1];
    const next =
      rows.length > filter.limit && last !== undefined ? { at: last.cursorAt, id: last.id } : null;
    return { items, next };
  }

  async get(tx: TenantTransaction, viewer: BlockerViewer, id: string): Promise<Blocker> {
    const { visibility } = await this.access.authorise(tx, viewer);
    const blocker = await this.deps.repository.findById(tx, viewer.projectId, visibility, id);
    if (blocker === null) throw blockerNotFound();
    return blocker;
  }

  async summary(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    { asOf, ...filter }: SummaryQuestion,
  ): Promise<BlockerSummary> {
    const { visibility } = await this.access.authorise(tx, viewer);
    const on = asOf ?? dubaiDate(this.deps.clock.now());
    const rows = await this.overview.openRows(tx, viewer.projectId, visibility, filter);
    return summarise(rows, on);
  }

  async listForActivity(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    query: ActivityQuery,
  ): Promise<readonly ActivityBlocker[]> {
    if (query.wbsNodeId === undefined && query.locationId === undefined) {
      throw new RequestValidationError([
        { path: 'locationId', message: 'Name a place or an activity.' },
      ]);
    }
    const standing = await this.access.standing(tx, viewer);
    if (standing === null) return [];
    const visibility = await this.access.visibilityFor(tx, viewer, standing);
    const limit = Math.min(query.limit, MAX_ACTIVITY_ROWS);
    return this.overview.activityRows(tx, viewer.projectId, visibility, { ...query, limit });
  }

  private async checkPermissionToRaise(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    standing: Standing,
    input: RaiseBlocker,
  ): Promise<string | null> {
    const { repository } = this.deps;
    let path: string | null = null;
    if (input.locationId !== undefined) {
      path = await repository.locationPath(tx, viewer.projectId, input.locationId);
      if (path === null) throw referenceInvalid('locationId');
    }
    const placement = { locationPath: path, discipline: input.discipline };
    if (!may(viewer, 'blocker:create', placement)) throw blockerForbidden();
    // Refused before any organisation is looked up, so the answer says nothing about the party.
    if (input.blockedOrgId !== viewer.principal.orgId && !standing.oversees) {
      throw blockerForbidden();
    }
    if (
      input.wbsNodeId !== undefined &&
      !(await repository.isActivity(tx, viewer.projectId, input.wbsNodeId))
    ) {
      throw referenceInvalid('wbsNodeId');
    }
    return path;
  }

  private checkNeededBy(neededBy: string): void {
    if (neededBy < dubaiDate(this.deps.clock.now())) {
      throw new RequestValidationError([{ path: 'neededBy', message: 'Today or later.' }]);
    }
  }

  /**
   * The source record must be visible to the raiser. Its discipline, when it has one, is the
   * blocker's: the raiser may not choose another, and must be allowed to raise in it.
   */
  private async disciplineOf(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    { source, discipline: chosen }: RaiseBlocker,
    locationPath: string | null,
  ): Promise<string | null> {
    if (source.refType === undefined || source.refId === undefined) return chosen ?? null;
    const seen = await this.deps.sources.view(tx, viewer, source.refType, source.refId);
    if (seen === null) throw referenceInvalid('source');
    const { discipline } = seen;
    if (discipline === null) return chosen ?? null;
    if (chosen !== undefined && disciplineKey(chosen) !== disciplineKey(discipline)) {
      throw referenceInvalid('discipline');
    }
    if (!may(viewer, 'blocker:create', { locationPath, discipline })) throw blockerForbidden();
    return discipline;
  }

  /**
   * A repeat of the caller's own `clientId` returns the record it made, as id and ref only. The
   * same id with other content is `422 CLIENT_ID_REUSED` (conventions section 4.5).
   */
  private async replayed(
    tx: TenantTransaction,
    { principal, projectId }: BlockerViewer,
    input: RaiseBlocker,
  ): Promise<RaisedBlocker | null> {
    const { clientId } = input;
    if (clientId === undefined) return null;
    const { repository } = this.deps;
    await repository.lock(tx, `blocker.client:${principal.tenantId}:${clientId}`);
    const own = { projectId, orgId: principal.orgId, userId: principal.userId, clientId };
    const found = await repository.findOwnRaise(tx, own);
    if (found === null) return null;
    if (found.fingerprint !== raiseFingerprint(input)) throw clientIdReused();
    return { blockerId: found.id, ref: found.ref, created: false };
  }

  /**
   * One open blocker per source and party pair (design section 2.6). A collision the caller
   * cannot see answers exactly like a source the caller cannot see.
   */
  private async converged(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    standing: Standing,
    input: RaiseBlocker,
  ): Promise<RaisedBlocker | null> {
    const { refType, refId, kind } = input.source;
    if (refType === undefined || refId === undefined) return null;
    const key: SourceKey = {
      sourceKind: kind,
      sourceRefType: refType,
      sourceRefId: refId,
      ownerOrgId: viewer.principal.orgId,
      blockedOrgId: input.blockedOrgId,
      ...(input.blockingOrgId === undefined ? {} : { blockingOrgId: input.blockingOrgId }),
    };
    const { repository } = this.deps;
    await repository.lock(tx, sourceLock(viewer.projectId, key));
    // Read after the lock: the raise this one waited for may be the first at its location.
    const visibility = await this.access.visibilityFor(tx, viewer, standing);
    const found = await repository.findOpenBySource(tx, viewer.projectId, visibility, key);
    if (found !== null) return { blockerId: found.id, ref: found.ref, created: false };
    if (!(await repository.sourceTaken(tx, viewer.projectId, key))) return null;
    this.deps.logger.info(
      { projectId: viewer.projectId, reason: 'BLOCKER_SOURCE_COLLISION_HIDDEN', sourceId: refId },
      'A source raise met a blocker the caller cannot see',
    );
    throw referenceInvalid('source');
  }

  private async create(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    input: RaiseBlocker,
    {
      blocking,
      proxyOrgId,
      discipline,
      holder,
    }: Parties & { readonly discipline: string | null; readonly holder: Holder },
  ): Promise<RaisedBlocker> {
    const { principal, projectId } = viewer;
    const { repository, numbering, audit, clock, outbox } = this.deps;
    const cause = causeOf(blocking);
    const { formatted: ref } = await numbering.allocateNumber(tx, {
      projectId,
      series: BLOCKER_SERIES,
    });
    const now = clock.now();
    const workflowInstanceId = randomUUID();
    const blockerId = await insertGuarded(() =>
      repository.insert(tx, {
        ...newRow(input, holder.blockingOrgId),
        workflowInstanceId,
        discipline,
        tenantId: principal.tenantId,
        projectId,
        ref,
        ownerOrgId: principal.orgId,
        proxyOrgId,
        ...cause,
        createdBy: principal.userId,
        updatedBy: principal.userId,
        createdAt: now,
        updatedAt: now,
      }),
    );
    const at = { tenantId: principal.tenantId, projectId, blockerId };
    await repository.recordRaised(tx, { ...at, userId: principal.userId, at: now });
    await audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'blocker.raised',
      recordType: 'blocker',
      recordId: blockerId,
      after: {
        ref,
        causeClass: cause.causeClass,
        proxyOrgId,
        routingSource: holder.routing.source,
        ...(holder.suggestedOrgId === undefined
          ? {}
          : { matrixSuggestedOrgId: holder.suggestedOrgId }),
      },
    });
    const stored = await repository.findStored(tx, projectId, blockerId);
    await emitRaised(outbox, tx, viewer, stored);
    await this.deps.flow.start(tx, viewer, stored, { instanceId: workflowInstanceId });
    // The audit chain keeps hashes, so support reads the routing from this line.
    this.deps.logger.info(
      {
        projectId,
        blockerId,
        ref,
        routingSource: holder.routing.source,
        matrixSuggestedOrgId: holder.suggestedOrgId,
      },
      'Blocker raised',
    );
    // Said only when the server chose the company, so a raise that names one answers as before.
    const routing = holder.routing.source === 'matrix' ? { routing: holder.routing } : {};
    return { blockerId, ref, created: true, ...routing };
  }
}
