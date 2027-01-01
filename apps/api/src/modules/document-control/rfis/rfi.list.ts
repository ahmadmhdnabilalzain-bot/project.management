/** The register a company is shown: one reading of it for the screen and for an export. */
import type { ListRfisQuery } from '@pm/contracts';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { Database } from '../../../platform/database/database.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import type { Rfi, RfiAccess, RfiCaller } from './rfi.model.js';
import type { RfiListRow, RfiRepository } from './rfi.repository.js';

/** Rows read per query while a page is filled; above the largest page. */
const BATCH = 200;

export interface RfiListDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly repository: Pick<RfiRepository, 'page'>;
  readonly clock: Clock;
}

export interface RfiListRequest {
  readonly caller: RfiCaller;
  readonly projectId: string;
  readonly access: RfiAccess;
  readonly query: Omit<ListRfisQuery, 'cursor'>;
  readonly from?: InstantPosition | undefined;
}

export interface RfiPage {
  readonly items: readonly Rfi[];
  readonly next: InstantPosition | null;
}

/** Rows the policy hides are skipped, so a page is short only when the log ends. */
export function listRfis(deps: RfiListDependencies, request: RfiListRequest): Promise<RfiPage> {
  const { repository, clock } = deps;
  const { caller, projectId, access, query, from } = request;
  const { limit } = query;
  const scope = { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId };
  return deps.database.withScope(scope, async (tx) => {
    const visible: RfiListRow[] = [];
    let after = from;
    for (;;) {
      const page = await repository.page(tx, projectId, {
        states: query['filter[state]'],
        overdueOn: query['filter[overdue]'] === 'true' ? dubaiDateOf(clock.now()) : undefined,
        waitingOn: query['filter[waitingOn]'] === 'me' ? caller.orgId : undefined,
        after,
        limit: BATCH,
      });
      visible.push(...page.filter((row) => access.mayView(row)));
      const end = page.at(-1);
      after = end && { at: end.cursorAt, id: end.id };
      if (visible.length > limit || page.length < BATCH) break;
    }
    const items = visible.slice(0, limit);
    const last = items.at(-1);
    return {
      items,
      next: visible.length > limit && last ? { at: last.cursorAt, id: last.id } : null,
    };
  });
}
