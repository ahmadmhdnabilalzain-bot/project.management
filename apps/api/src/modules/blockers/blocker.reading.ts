/**
 * The reads a screen needs besides the register itself: one blocker with its history and the steps
 * the caller is offered, and the names behind the ids (design section 3). Both answer only within
 * what the caller sees.
 */
import type { BlockerDetail, BlockerDirectory, BlockerHistoryEntry } from '@pm/contracts';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { BlockerAccess } from './blocker.access.js';
import { toResponse } from './blocker.commands.js';
import { blockerNotFound } from './blocker.errors.js';
import { stepsFor } from './blocker.lifecycle.rules.js';
import type { BlockerViewer } from './blocker.model.js';
import type { BlockerRepository, BlockerUpdateRow } from './blocker.repository.js';
import { may, mayAnywhere } from './blocker.visibility.js';

/** Far above a tower's breakdown; past it the answer says that it is cut. */
export const DIRECTORY_LIMIT = 2_000;

export class BlockerReading {
  private readonly access: BlockerAccess;

  constructor(private readonly repository: BlockerRepository) {
    this.access = new BlockerAccess(repository);
  }

  async detail(tx: TenantTransaction, viewer: BlockerViewer, id: string): Promise<BlockerDetail> {
    const { projectId } = viewer;
    const { standing, visibility } = await this.access.authorise(tx, viewer);
    const blocker = await this.repository.findById(tx, projectId, visibility, id);
    if (blocker === null) throw blockerNotFound();
    const rows = await this.repository.history(tx, projectId, id);
    const users = [...new Set(rows.flatMap((row) => row.byUserId ?? []))];
    const companies = await this.repository.companiesOfUsers(tx, projectId, users);
    const locationPath =
      blocker.locationId === null
        ? null
        : await this.repository.placePath(tx, projectId, blocker.locationId);
    return {
      ...toResponse(blocker),
      history: rows.map((row) => historyEntry(row, companies)),
      actions: stepsFor(blocker, viewer, standing, locationPath),
    };
  }

  async directory(tx: TenantTransaction, viewer: BlockerViewer): Promise<BlockerDirectory> {
    const { projectId } = viewer;
    const { standing, visibility } = await this.access.authorise(tx, viewer);
    const disciplines = await this.repository.disciplines(tx, projectId, visibility);
    const companies = await this.repository.companies(tx, projectId);
    const places = await this.repository.locations(tx, projectId, DIRECTORY_LIMIT + 1);
    const activities = await this.repository.activities(tx, projectId, DIRECTORY_LIMIT + 1);
    const canRaise = standing.active && mayAnywhere(viewer, 'blocker:create');
    return {
      me: { oversees: standing.oversees, canRaise },
      companies: [...companies],
      locations: places
        .slice(0, DIRECTORY_LIMIT)
        .filter((place) => may(viewer, 'blocker:view', { locationPath: place.path }))
        .map(({ path, isLive, ...place }) => ({
          ...place,
          canRaise: canRaise && isLive && may(viewer, 'blocker:create', { locationPath: path }),
        })),
      activities: activities.slice(0, DIRECTORY_LIMIT),
      disciplines: [...disciplines],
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
