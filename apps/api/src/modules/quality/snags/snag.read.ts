/** What a caller is shown of a snag: all of it, or nothing (`404`). */
import {
  SNAG_LIMITS,
  type SnagBurndown,
  type SnagDetail,
  type SnagPage,
  type SnagPriority,
  type SnagSummary,
} from '@pm/contracts';
import { addDays, type CivilDate, dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import type { Caller, OpenStepOf } from '../inspections/inspection.read.js';
import type { InspectionRepository } from '../inspections/inspection.repository.js';
import { seesSnag, snagReachOf } from './snag.access.js';
import { snagNotFound } from './snag.errors.js';
import type { SnagFilter, SnagRepository, StoredSnag } from './snag.repository.js';

const iso = (at: Date | null): string | null => at?.toISOString() ?? null;

function summaryOf(snag: StoredSnag): SnagSummary {
  return {
    id: snag.id,
    ref: snag.ref,
    snagListId: snag.snagListId,
    status: snag.status as SnagSummary['status'],
    title: snag.title,
    locationNodeId: snag.locationNodeId,
    disciplineCode: snag.disciplineCode,
    priority: snag.priority as SnagPriority,
    criticality: snag.criticality as SnagSummary['criticality'],
    dueOn: snag.dueOn,
    assignedOrgId: snag.assignedOrgId,
    rowVersion: snag.rowVersion,
  };
}

const FINISHED: ReadonlySet<string> = new Set(['accepted', 'waived']);

/** Open and logged counts at the end of each day, from the moves in order. */
export function burndown(
  moves: readonly { readonly snagId: string; readonly to: string; readonly at: Date }[],
  today: CivilDate,
): SnagBurndown['days'] {
  const [first] = moves;
  if (first === undefined) return [];
  const status = new Map<string, string>();
  const days: SnagBurndown['days'] = [];
  let next = 0;
  const earliest = addDays(today, 1 - SNAG_LIMITS.days);
  for (let day = dubaiDateOf(first.at); day <= today; day = addDays(day, 1)) {
    let move = moves[next];
    while (move !== undefined && dubaiDateOf(move.at) <= day) {
      status.set(move.snagId, move.to);
      next += 1;
      move = moves[next];
    }
    if (day < earliest) continue;
    const open = [...status.values()].filter((to) => !FINISHED.has(to)).length;
    days.push({ day, open, logged: status.size });
  }
  return days;
}

export class SnagReads {
  constructor(
    private readonly repository: SnagRepository,
    private readonly places: Pick<InspectionRepository, 'places'>,
    private readonly openStepOf: OpenStepOf,
  ) {}

  /** A snag the caller may see; else `404`. */
  async visible(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    id: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<StoredSnag> {
    const snag = await this.repository.find(tx, id, options);
    if (snag?.projectId !== projectId || !seesSnag(principal, projectId, snag)) {
      throw snagNotFound();
    }
    return snag;
  }

  /** A page of what the caller may see. The query holds the filter: hidden rows are not read. */
  async list(
    tx: TenantTransaction,
    caller: Caller,
    filter: SnagFilter,
    limit: number,
  ): Promise<{ items: SnagPage['items']; next: InstantPosition | null }> {
    const reach = await this.reach(tx, caller);
    const rows = await this.repository.list(tx, caller.projectId, reach, filter, limit + 1);
    const page = rows.slice(0, limit);
    return {
      items: page.map(summaryOf),
      next: rows.length > limit ? (page.at(-1)?.position ?? null) : null,
    };
  }

  /** Counts only the snags the caller may see. */
  async burndown(
    tx: TenantTransaction,
    caller: Caller,
    snagListId: string,
    now: Date,
  ): Promise<SnagBurndown> {
    if ((await this.repository.findList(tx, caller.projectId, snagListId)) === null) {
      throw snagNotFound();
    }
    const moves = await this.repository.listHistory(tx, await this.reach(tx, caller), snagListId);
    return { days: burndown(moves, dubaiDateOf(now)) };
  }

  async detail(tx: TenantTransaction, caller: Caller, id: string): Promise<SnagDetail> {
    const snag = await this.visible(tx, caller, id);
    const { orgId, userId } = caller.principal;
    const history = await this.repository.history(tx, snag.id);
    const openStep =
      snag.workflowInstanceId === null
        ? null
        : await this.openStepOf(tx, snag.workflowInstanceId, orgId, userId);
    return {
      ...summaryOf(snag),
      description: snag.description,
      lang: snag.lang as SnagDetail['lang'],
      ownerOrgId: snag.ownerOrgId,
      fixingOrgId: snag.fixingOrgId,
      loggedAt: snag.loggedAt.toISOString(),
      rectifiedAt: iso(snag.rectifiedAt),
      verifiedAt: iso(snag.verifiedAt),
      acceptedAt: iso(snag.acceptedAt),
      waivedAt: iso(snag.waivedAt),
      waivedReason: snag.waivedReason,
      history: history.map((move) => ({
        from: move.fromStatus as SnagDetail['status'] | null,
        to: move.toStatus as SnagDetail['status'],
        at: move.at.toISOString(),
        comment: move.comment,
      })),
      openStep,
    };
  }

  private async reach(tx: TenantTransaction, { principal, projectId }: Caller) {
    return snagReachOf(principal, projectId, await this.places.places(tx, projectId));
  }
}
