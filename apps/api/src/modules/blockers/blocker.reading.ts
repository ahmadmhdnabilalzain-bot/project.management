/**
 * The reads a screen needs besides the register itself: one blocker with its history and the steps
 * the caller is offered, and the names behind the ids (design section 3). Both answer only within
 * what the caller sees.
 */
import type { BlockerDetail, BlockerDirectory, BlockerHistoryEntry } from '@pm/contracts';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { findSharedRecordUploaders } from '../attachments/record-files.js';
import { BlockerAccess } from './blocker.access.js';
import { BLOCKER_RECORD_TYPE } from './blocker.attachments.js';
import { toResponse } from './blocker.commands.js';
import { blockerNotFound } from './blocker.errors.js';
import type { BlockerFlow } from './blocker.flow.js';
import { holderHasActed, stepsFor } from './blocker.lifecycle.rules.js';
import type { BlockerViewer } from './blocker.model.js';
import type { BlockerRepository, BlockerUpdateRow } from './blocker.repository.js';
import { may, mayAnywhere } from './blocker.visibility.js';

/** Far above a tower's breakdown; past it the answer says that it is cut. */
export const DIRECTORY_LIMIT = 2_000;

export class BlockerReading {
  private readonly access: BlockerAccess;

  constructor(
    private readonly repository: BlockerRepository,
    private readonly flow: Pick<BlockerFlow, 'clearDeclined'>,
  ) {
    this.access = new BlockerAccess(repository);
  }

  async detail(tx: TenantTransaction, viewer: BlockerViewer, id: string): Promise<BlockerDetail> {
    const { projectId } = viewer;
    const { standing, visibility } = await this.access.authorise(tx, viewer);
    const blocker = await this.repository.findById(tx, projectId, visibility, id);
    if (blocker === null) throw blockerNotFound();
    const rows = await this.repository.history(tx, projectId, id);
    const uploads = await findSharedRecordUploaders(tx, BLOCKER_RECORD_TYPE, id);
    const users = [
      ...new Set([
        ...rows.flatMap((row) => row.byUserId ?? []),
        ...uploads.map((upload) => upload.uploadedBy),
      ]),
    ];
    const companies = await this.repository.companiesOfUsers(tx, projectId, users);
    const named = new Set([
      blocker.ownerOrgId,
      blocker.blockedOrgId,
      blocker.blockingOrgId,
      blocker.proxyOrgId,
      ...companies.values(),
      ...rows.flatMap((row) => [row.blockingOrgBefore, row.blockingOrgAfter]),
    ]);
    const all = await this.repository.companies(tx, projectId);
    const locationPath =
      blocker.locationId === null
        ? null
        : await this.repository.placePath(tx, projectId, blocker.locationId);
    const steps = stepsFor(blocker, viewer, standing, locationPath, holderHasActed(rows));
    // Offered only if the engine would still take it.
    const declined =
      steps.includes('resolve') && (await this.flow.clearDeclined(tx, projectId, blocker));
    return {
      ...toResponse(blocker),
      history: rows.map((row) => historyEntry(row, companies)),
      actions: declined ? steps.filter((step) => step !== 'resolve') : steps,
      files: uploads.map((upload) => ({
        attachmentId: upload.id,
        byOrgId: companies.get(upload.uploadedBy) ?? null,
      })),
      companies: all
        .filter((company) => named.has(company.organisationId))
        .map(({ organisationId, nameEn, nameAr }) => ({ organisationId, nameEn, nameAr })),
    };
  }

  /**
   * A caller learns the names it has a use for: what it may name on a blocker (none, if it can
   * neither raise nor hand over) and what stands on the blockers it sees. A company that does not
   * oversee the project may name those with a login; the others are not its to know.
   */
  async directory(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    /** For the form of a new blocker: nothing that was removed, and only places to raise at. */
    { forRaising = false }: { readonly forRaising?: boolean } = {},
  ): Promise<BlockerDirectory> {
    const { projectId } = viewer;
    const { orgId } = viewer.principal;
    const { standing, visibility } = await this.access.authorise(tx, viewer);
    const canRaise = standing.active && mayAnywhere(viewer, 'blocker:create');
    const names = canRaise || (standing.active && mayAnywhere(viewer, 'blocker:assign'));
    const referenced = await this.repository.referenced(tx, projectId, visibility);
    const companies = (await this.repository.companies(tx, projectId)).flatMap((company) => {
      const { organisationId, nameEn, nameAr, isCurrent, hasLogin } = company;
      const canBeNamed =
        names && isCurrent && (standing.oversees || hasLogin || organisationId === orgId);
      return canBeNamed || referenced.companies.has(organisationId)
        ? [{ organisationId, nameEn, nameAr, canBeNamed }]
        : [];
    });
    const places = await this.repository.locations(tx, projectId, DIRECTORY_LIMIT + 1);
    const activities = await this.repository.activities(tx, projectId, DIRECTORY_LIMIT + 1);
    // Also for a person who raises and reads no register: they are offered where they may raise.
    const offered = (path: string) =>
      may(viewer, 'blocker:view', { locationPath: path }) ||
      (canRaise && may(viewer, 'blocker:create', { locationPath: path }));
    return {
      me: {
        organisationId: orgId,
        placeRequired: canRaise && !may(viewer, 'blocker:create', { locationPath: null }),
        oversees: standing.oversees,
        canRaise,
      },
      companies,
      locations: places
        .slice(0, DIRECTORY_LIMIT)
        .filter((place) => offered(place.path) && (!forRaising || place.isLive))
        .map(({ path, isLive, ...place }) => ({
          ...place,
          canRaise: canRaise && isLive && may(viewer, 'blocker:create', { locationPath: path }),
        })),
      activities: activities
        .slice(0, DIRECTORY_LIMIT)
        .filter((activity) =>
          forRaising ? names && activity.isLive : names || referenced.activities.has(activity.id),
        )
        .map(({ isLive: _isLive, ...activity }) => activity),
      disciplines: [...(await this.repository.disciplines(tx, projectId, visibility))],
      truncated: places.length > DIRECTORY_LIMIT || activities.length > DIRECTORY_LIMIT,
    };
  }
}

function historyEntry(
  row: BlockerUpdateRow,
  companies: ReadonlyMap<string, string>,
): BlockerHistoryEntry {
  return {
    // The CHECK of the table holds the list.
    kind: row.kind as BlockerHistoryEntry['kind'],
    at: row.at.toISOString(),
    byOrgId: row.byUserId === null ? null : (companies.get(row.byUserId) ?? null),
    note: row.note,
    lang: row.lang,
    clearDateBefore: row.clearDateBefore,
    clearDateAfter: row.clearDateAfter,
    blockingOrgBefore: row.blockingOrgBefore,
    blockingOrgAfter: row.blockingOrgAfter,
  };
}
