import {
  ParticipationRepository,
  principalFor,
  type SeatPrincipal,
} from '../../../auth-session/index.js';
import type { Database } from '../../../../platform/database/database.js';
import { openWorkItems, type OpenWorkItem, type WorkItemPosition } from '../../workflow/index.js';
import { presentationOf, type PresentDependencies, visibleRecords } from '../feed/present.js';
import type { NotificationViewer, RecordPresentation } from '../ports.js';

export const BADGE_CAP = 99;
/** A count looks at no more items than this (ADR-0015 D2), so past it the number is a floor. */
const COUNT_WINDOW = BADGE_CAP + 1;

export interface MyWorkFilters {
  readonly project?: string | undefined;
  readonly recordType?: string | undefined;
  readonly overdueOnly?: boolean;
  readonly dueBy?: string | undefined;
}

export interface MyWorkItem {
  readonly id: string;
  readonly projectId: string;
  readonly stepKey: string;
  readonly dueAt: string | null;
  readonly overdue: boolean;
  readonly since: Date;
  readonly record: RecordPresentation & { readonly type: string; readonly id: string };
}

export interface MyWorkPage {
  readonly items: readonly MyWorkItem[];
  /** Pass as `after` for the next page; `null` when there is none. */
  readonly next: WorkItemPosition | null;
}

export interface Badge {
  readonly count: number;
  readonly capped: boolean;
}

export interface MyWorkDependencies extends Omit<PresentDependencies, 'types'> {
  readonly database: Pick<Database, 'withTenant' | 'withScope'>;
  readonly clock: { readonly now: () => Date };
}

/** Due date first and none last, then the id: the order the database gives within a project. */
function inWorkingOrder(a: OpenWorkItem, b: OpenWorkItem): number {
  if (a.dueAt !== b.dueAt) {
    if (a.dueAt === null) return 1;
    if (b.dueAt === null) return -1;
    return a.dueAt < b.dueAt ? -1 : 1;
  }
  return a.id < b.id ? -1 : 1;
}

/**
 * What waits for one person (ADR-0015 D2), over the engine's work items. Items are private to a
 * project, so each of the person's projects is read in its own scope, the seat a request of theirs
 * would have. An item whose record they may no longer open is neither listed nor counted.
 */
export class MyWork {
  private readonly participations = new ParticipationRepository();

  constructor(private readonly deps: MyWorkDependencies) {}

  async list(
    viewer: NotificationViewer,
    filters: MyWorkFilters,
    page: { readonly limit: number; readonly after?: WorkItemPosition | undefined },
  ): Promise<MyWorkPage> {
    const now = this.deps.clock.now();
    // One more than the page, to know whether there is a next one.
    const found = await this.candidates(viewer, filters, now, page.limit + 1, page.after);
    const scanned = found.slice(0, page.limit);
    const last = scanned.at(-1);
    return {
      items: await this.visible(viewer, scanned, now),
      next: found.length > page.limit && last ? { dueAt: last.dueAt, id: last.id } : null,
    };
  }

  /** Counts exactly what the list could show, so a number never reveals a hidden record. */
  async counts(viewer: NotificationViewer): Promise<{ open: Badge; overdue: Badge }> {
    const now = this.deps.clock.now();
    const count = async (filters: MyWorkFilters): Promise<Badge> => {
      const found = await this.candidates(viewer, filters, now, COUNT_WINDOW);
      const shown = (await this.visible(viewer, found, now)).length;
      return { count: Math.min(shown, BADGE_CAP), capped: shown > BADGE_CAP };
    };
    return { open: await count({}), overdue: await count({ overdueOnly: true }) };
  }

  private async candidates(
    viewer: NotificationViewer,
    filters: MyWorkFilters,
    now: Date,
    limit: number,
    after?: WorkItemPosition,
  ): Promise<readonly OpenWorkItem[]> {
    const recordTypes = [...this.deps.describers.keys()].filter(
      (type) =>
        this.deps.switches.isRecordTypeEnabled(type) &&
        (filters.recordType === undefined || type === filters.recordType),
    );
    const dueBy = [filters.dueBy, filters.overdueOnly ? now.toISOString() : undefined]
      .filter((at) => at !== undefined)
      .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
    const found: OpenWorkItem[] = [];
    for (const seat of await this.seats(viewer, filters.project)) {
      found.push(
        ...(await this.deps.database.withScope(seat.scope, (tx) =>
          openWorkItems(tx, { userId: viewer.userId, recordTypes, after, dueBy, limit }),
        )),
      );
    }
    return found.sort(inWorkingOrder).slice(0, limit);
  }

  /** The person's seats in the company they act for that give access now. */
  private async seats(
    { tenantId, userId, organisationId }: NotificationViewer,
    projectId: string | undefined,
  ): Promise<readonly SeatPrincipal[]> {
    const held = await this.deps.database.withTenant(tenantId, (tx) =>
      this.participations.listParticipations(tx, tenantId, userId, organisationId),
    );
    return held
      .filter((seat) => projectId === undefined || seat.projectId === projectId)
      .flatMap((participation) => {
        const seat = principalFor(participation);
        return seat === null ? [] : [seat];
      });
  }

  private async visible(
    viewer: NotificationViewer,
    items: readonly OpenWorkItem[],
    now: Date,
  ): Promise<readonly MyWorkItem[]> {
    const records = await visibleRecords(this.deps, viewer, items);
    return items.flatMap((item) => {
      const record = records.get(`${item.recordType}:${item.recordId}`);
      if (record === undefined) return [];
      const { id, projectId, stepKey, dueAt, recordType, recordId, createdAt } = item;
      return [
        {
          id,
          projectId,
          stepKey,
          dueAt,
          overdue: dueAt !== null && Date.parse(dueAt) < now.getTime(),
          since: new Date(createdAt),
          record: { ...presentationOf(record), type: recordType, id: recordId },
        },
      ];
    });
  }
}
