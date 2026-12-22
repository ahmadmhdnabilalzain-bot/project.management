import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import type { Clock } from '../../platform/events/clock.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import type { NumberingService } from '../../platform/numbering/index.js';
import {
  blockerForbidden,
  blockerNotFound,
  clientIdReused,
  proxyRequired,
  referenceInvalid,
} from './blocker.errors.js';
import type { Blocker, BlockerViewer, RaiseBlocker, RaisedBlocker } from './blocker.model.js';
import type {
  BlockerFilter,
  BlockerRepository,
  ProjectMember,
  SourceKey,
} from './blocker.repository.js';
import {
  blockingAppointment,
  causeOf,
  dubaiDate,
  insertGuarded,
  newRow,
  raiseFingerprint,
} from './blocker.rules.js';
import {
  type BlockerVisibility,
  may,
  mayAnywhere,
  type Standing,
  standingOf,
} from './blocker.visibility.js';
import { Blockers, type BlockerSources } from './blockers.port.js';

const BLOCKER_SERIES = 'BLK';

export interface BlockerPage {
  readonly items: readonly Blocker[];
  readonly next: { readonly createdAt: Date; readonly id: string } | null;
}

export interface BlockerServiceDependencies {
  readonly repository: BlockerRepository;
  readonly sources: BlockerSources;
  readonly numbering: NumberingService;
  readonly moneyGuard: MoneyGuard;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly logger: Pick<PinoLogger, 'info'>;
}

interface Parties {
  readonly blocking: ProjectMember;
  readonly proxyOrgId: string | null;
}

interface Authorised {
  readonly standing: Standing;
  readonly visibility: BlockerVisibility;
}

/**
 * The blocker register (design `docs/design/blocker-register.md`). Every method runs in the
 * caller's scoped transaction and applies the viewer's permission and party reach.
 */
export class BlockerService extends Blockers {
  constructor(private readonly deps: BlockerServiceDependencies) {
    super();
  }

  async raise(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    input: RaiseBlocker,
  ): Promise<RaisedBlocker> {
    const standing = await this.requireStanding(tx, viewer);
    // A suspended organisation writes nothing, and a replay is a retry of a write.
    if (!standing.active) throw blockerForbidden();
    if (!mayAnywhere(viewer, 'blocker:create')) throw blockerForbidden();
    // Before the reference checks: a location removed since must not lose a saved blocker.
    const replay = await this.replayed(tx, viewer, input);
    if (replay !== null) return replay;
    await this.checkPermissionToRaise(tx, viewer, standing, input);
    this.deps.moneyGuard.checkAll({
      titleEn: input.titleEn,
      titleAr: input.titleAr,
      description: input.description,
    });
    this.checkNeededBy(input.neededBy);
    await this.checkSource(tx, viewer, input);
    const converged = await this.converged(tx, viewer, standing, input);
    if (converged !== null) return converged;
    const parties = await this.parties(tx, viewer, input);
    return this.create(tx, viewer, input, parties);
  }

  async canView(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    blockerIds: readonly string[],
  ): Promise<readonly string[]> {
    const visibility = await this.visibility(tx, viewer);
    if (visibility === null) return [];
    return this.deps.repository.visibleIds(tx, viewer.projectId, visibility, blockerIds);
  }

  async list(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    filter: Omit<BlockerFilter, 'lateOn'> & { readonly late?: boolean | undefined },
  ): Promise<BlockerPage> {
    const { visibility } = await this.authorise(tx, viewer);
    const { late, ...rest } = filter;
    const rows = await this.deps.repository.list(tx, viewer.projectId, visibility, {
      ...rest,
      lateOn: late === true ? dubaiDate(this.deps.clock.now()) : undefined,
    });
    const items = rows.slice(0, filter.limit);
    const last = items.at(-1);
    const next =
      rows.length > filter.limit && last !== undefined
        ? { createdAt: last.createdAt, id: last.id }
        : null;
    return { items, next };
  }

  async get(tx: TenantTransaction, viewer: BlockerViewer, id: string): Promise<Blocker> {
    const { visibility } = await this.authorise(tx, viewer);
    const blocker = await this.deps.repository.findById(tx, viewer.projectId, visibility, id);
    if (blocker === null) throw blockerNotFound();
    return blocker;
  }

  private async standing(tx: TenantTransaction, viewer: BlockerViewer): Promise<Standing | null> {
    const members = await this.deps.repository.members(tx, viewer.projectId, [
      viewer.principal.orgId,
    ]);
    return standingOf(members.filter((member) => member.accessMode === 'user'));
  }

  private async visibility(
    tx: TenantTransaction,
    viewer: BlockerViewer,
  ): Promise<BlockerVisibility | null> {
    const standing = await this.standing(tx, viewer);
    return standing === null ? null : this.visibilityFor(tx, viewer, standing);
  }

  private async visibilityFor(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    standing: Standing,
  ): Promise<BlockerVisibility> {
    const { orgId } = viewer.principal;
    const places = await this.deps.repository.placesWithin(
      tx,
      viewer.projectId,
      orgId,
      standing.oversees,
    );
    return {
      orgId,
      oversees: standing.oversees,
      locationIds: places
        .filter((place) => may(viewer, 'blocker:view', place.path))
        .map((place) => place.locationId),
      unlocated: may(viewer, 'blocker:view'),
    };
  }

  /** The standing of a caller with a part in the project, else `404`. */
  private async requireStanding(tx: TenantTransaction, viewer: BlockerViewer): Promise<Standing> {
    const standing = await this.standing(tx, viewer);
    if (standing === null) throw blockerNotFound();
    return standing;
  }

  /** The standing and the visibility of a caller with a part in the project, else `404`. */
  private async authorise(tx: TenantTransaction, viewer: BlockerViewer): Promise<Authorised> {
    const standing = await this.requireStanding(tx, viewer);
    return { standing, visibility: await this.visibilityFor(tx, viewer, standing) };
  }

  private async checkPermissionToRaise(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    standing: Standing,
    input: RaiseBlocker,
  ): Promise<void> {
    const { repository } = this.deps;
    let path: string | null = null;
    if (input.locationId !== undefined) {
      path = await repository.locationPath(tx, viewer.projectId, input.locationId);
      if (path === null) throw referenceInvalid('locationId');
    }
    if (!may(viewer, 'blocker:create', path)) throw blockerForbidden();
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
  }

  private checkNeededBy(neededBy: string): void {
    if (neededBy < dubaiDate(this.deps.clock.now())) {
      throw new RequestValidationError([{ path: 'neededBy', message: 'Today or later.' }]);
    }
  }

  private async checkSource(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    { source }: RaiseBlocker,
  ): Promise<void> {
    if (source.refType === undefined || source.refId === undefined) return;
    if (!(await this.deps.sources.canSee(tx, viewer, source.refType, source.refId))) {
      throw referenceInvalid('source');
    }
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
      blockingOrgId: input.blockingOrgId,
    };
    const { repository } = this.deps;
    await repository.lock(tx, `blocker.source:${viewer.projectId}:${Object.values(key).join(':')}`);
    // Read after the lock: the raise this one waited for may be the first at its location.
    const visibility = await this.visibilityFor(tx, viewer, standing);
    const found = await repository.findOpenBySource(tx, viewer.projectId, visibility, key);
    if (found !== null) return { blockerId: found.id, ref: found.ref, created: false };
    if (!(await repository.sourceTaken(tx, viewer.projectId, key))) return null;
    this.deps.logger.info(
      { projectId: viewer.projectId, reason: 'BLOCKER_SOURCE_COLLISION_HIDDEN', sourceId: refId },
      'A source raise met a blocker the caller cannot see',
    );
    throw referenceInvalid('source');
  }

  private async parties(
    tx: TenantTransaction,
    { principal, projectId }: BlockerViewer,
    { blockedOrgId, blockingOrgId }: RaiseBlocker,
  ): Promise<Parties> {
    const { repository } = this.deps;
    const members = await repository.members(tx, projectId, [blockedOrgId, blockingOrgId]);
    if (!members.some((member) => member.organisationId === blockedOrgId)) {
      throw referenceInvalid('blockedOrgId');
    }
    const blocking = blockingAppointment(members, blockingOrgId);
    if (blocking === undefined) throw referenceInvalid('blockingOrgId');
    if (blocking.hasLogin) return { blocking: blocking.member, proxyOrgId: null };
    const proxyOrgId = await repository.actingMainContractor(tx, projectId, principal.orgId);
    if (proxyOrgId === null || proxyOrgId === blockingOrgId) throw proxyRequired();
    return { blocking: blocking.member, proxyOrgId };
  }

  private async create(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    input: RaiseBlocker,
    { blocking, proxyOrgId }: Parties,
  ): Promise<RaisedBlocker> {
    const { principal, projectId } = viewer;
    const { repository, numbering, audit, clock } = this.deps;
    const cause = causeOf(blocking);
    const { formatted: ref } = await numbering.allocateNumber(tx, {
      projectId,
      series: BLOCKER_SERIES,
    });
    const now = clock.now();
    const blockerId = await insertGuarded(() =>
      repository.insert(tx, {
        ...newRow(input),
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
      after: { ref, causeClass: cause.causeClass, proxyOrgId },
    });
    this.deps.logger.info({ projectId, blockerId, ref }, 'Blocker raised');
    return { blockerId, ref, created: true };
  }
}
