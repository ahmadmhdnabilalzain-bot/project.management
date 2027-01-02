/** What a caller is shown of a snag: all of it, or nothing (`404`). */
import {
  SNAG_LIMITS,
  type SnagBurndown,
  type SnagListRecord,
  type SnagLists,
  type SnagDetail,
  type SnagPage,
  type SnagPriority,
  type SnagSummary,
} from '@pm/contracts';
import { addDays, type CivilDate, dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import { companyNames, lookup, projectNodes } from '../inspections/inspection.names.js';
import type { Caller, OpenStepOf } from '../inspections/inspection.read.js';
import type { InspectionRepository } from '../inspections/inspection.repository.js';
import type { NcrRepository } from '../ncr/ncr.repository.js';
import { mayOnSnag, seesSnag, snagReachOf } from './snag.access.js';
import { snagActionsFor } from './snag.actions.js';
import { snagNotFound } from './snag.errors.js';
import type { SnagFilter, SnagListRow, SnagRepository, StoredSnag } from './snag.repository.js';

const iso = (at: Date | null): string | null => at?.toISOString() ?? null;

/** How snags are summarised, with the names a screen shows. */
async function naming(tx: TenantTransaction, projectId: string, snags: readonly StoredSnag[]) {
  const { locations } = await projectNodes(tx, projectId);
  const location = lookup(locations);
  const company = await companyNames(
    tx,
    snags.flatMap((one) => [one.ownerOrgId, one.assignedOrgId, one.fixingOrgId].filter(isSet)),
  );
  const named = (id: string | null) => (id === null ? null : company(id));
  const of = (snag: StoredSnag): SnagSummary => ({
    id: snag.id,
    ref: snag.ref,
    snagListId: snag.snagListId,
    status: snag.status as SnagSummary['status'],
    title: snag.title,
    locationNodeId: snag.locationNodeId,
    location: location(snag.locationNodeId),
    disciplineCode: snag.disciplineCode,
    priority: snag.priority as SnagPriority,
    criticality: snag.criticality as SnagSummary['criticality'],
    dueOn: snag.dueOn,
    assignedOrgId: snag.assignedOrgId,
    assignedName: named(snag.assignedOrgId),
    rowVersion: snag.rowVersion,
  });
  return { of, company, named };
}

const isSet = (id: string | null): id is string => id !== null;

const listRecord = (row: SnagListRow, location: SnagListRecord['location']): SnagListRecord => ({
  id: row.id,
  nameEn: row.nameEn,
  nameAr: row.nameAr,
  scopeLocationNodeId: row.scopeLocationNodeId,
  location,
});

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
    private readonly places: Pick<InspectionRepository, 'places' | 'appointedDisciplines'>,
    private readonly openStepOf: OpenStepOf,
    private readonly parties: Pick<NcrRepository, 'party'>,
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
    const { of } = await naming(tx, caller.projectId, page);
    return {
      items: page.map(of),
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
    const { principal, projectId } = caller;
    const { orgId, userId } = principal;
    const { of, company, named } = await naming(tx, projectId, [snag]);
    const history = await this.repository.history(tx, snag.id);
    const openStep =
      snag.workflowInstanceId === null
        ? null
        : await this.openStepOf(tx, snag.workflowInstanceId, orgId, userId);
    const own = await this.parties.party(tx, projectId, orgId);
    return {
      ...of(snag),
      ownerName: company(snag.ownerOrgId),
      fixingName: named(snag.fixingOrgId),
      actions: snagActionsFor({ principal, partyType: own?.partyType }, snag, (permission) =>
        mayOnSnag(principal, projectId, permission, snag),
      ),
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

  /** The rounds of the project, each with its place. */
  async lists(tx: TenantTransaction, { projectId }: Caller): Promise<SnagLists> {
    const rows = await this.repository.lists(tx, projectId, SNAG_LIMITS.lists);
    const { locations } = await projectNodes(tx, projectId);
    const location = lookup(locations);
    return { items: rows.map((row) => listRecord(row, location(row.scopeLocationNodeId))) };
  }

  async listRecordOf(
    tx: TenantTransaction,
    { projectId }: Caller,
    id: string,
  ): Promise<SnagListRecord> {
    const row = await this.repository.findList(tx, projectId, id);
    if (row === null) throw snagNotFound();
    const { locations } = await projectNodes(tx, projectId);
    return listRecord(row, lookup(locations)(row.scopeLocationNodeId));
  }

  private async reach(tx: TenantTransaction, { principal, projectId }: Caller) {
    return snagReachOf(principal, projectId, await this.places.places(tx, projectId));
  }
}
