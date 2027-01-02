import type { WorkKind } from '@pm/contracts';
import {
  ParticipationRepository,
  principalFor,
  type SeatPrincipal,
} from '../../../auth-session/index.js';
import { inArray } from 'drizzle-orm';
import type { Database } from '../../../../platform/database/database.js';
import { organisations, users } from '../../../../platform/database/schema/index.js';
import {
  type DelegatedWork,
  openRecordSteps,
  openWorkItems,
  type OpenRecordStep,
  type OpenWorkItem,
  type WorkItemPosition,
} from '../../workflow/index.js';
import { firstVisible } from './first-visible.js';
import { presentationOf, type PresentDependencies, visibleRecords } from '../feed/present.js';
import type {
  HeldCandidate,
  NotificationViewer,
  RecordPresentation,
  WorkCandidate,
  WorkSource,
} from '../ports.js';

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
  readonly kind: WorkKind;
  readonly dueAt: string | null;
  readonly overdue: boolean;
  readonly since: Date;
  readonly record: RecordPresentation & { readonly type: string; readonly id: string };
}

/**
 * An item of the ball in court: the companies that hold it, and the people only where they are
 * the reader's own company's (design 02 §7.3).
 */
export interface CourtItem extends MyWorkItem {
  readonly holders: readonly string[];
  readonly people: readonly string[];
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
  readonly workSources: readonly WorkSource[];
  readonly delegated: Pick<DelegatedWork, 'delegatorsOf' | 'mayTake'>;
}

/** The steps that have a kind of their own; any other step is just a step. */
const KIND_OF_STEP: ReadonlyMap<string, WorkKind> = new Map<string, WorkKind>([
  ['contractorCheck', 'contractorCheck'],
  ['consultantReview', 'consultantReview'],
]);

/** What a row of an open step says, whoever asks for it. */
const asStep = <T extends { readonly stepKey: string }>({ stepKey, ...step }: T) => ({
  ...step,
  kind: KIND_OF_STEP.get(stepKey) ?? ('step' as const),
});

/** A step of the reader's list: theirs to take, or a colleague's whom they stand in for. */
const asCandidate = (
  { instanceId: _instance, stepId: _step, ownerUserId: _owner, ...item }: OpenWorkItem,
  actionable: boolean,
): WorkCandidate => ({ ...asStep(item), actionable });

/** A step's row of the ball in court: its companies once each, and who is assigned. */
const asHeld = ({ holders, ...step }: OpenRecordStep): HeldCandidate => ({
  ...asStep(step),
  holderOrgIds: [...new Set(holders.map((holder) => holder.organisationId))].sort(),
  holderUsers: holders,
});

/** The presenter drops what the reader may not act on; a holder's work is not the reader's. */
const asShown = (item: HeldCandidate): WorkCandidate => ({ ...item, actionable: true });

/** Due date first and none last, then the id: the order the database gives within a project. */
function inWorkingOrder(a: WorkItemPosition, b: WorkItemPosition): number {
  if (a.dueAt !== b.dueAt) {
    if (a.dueAt === null) return 1;
    if (b.dueAt === null) return -1;
    return a.dueAt < b.dueAt ? -1 : 1;
  }
  return a.id < b.id ? -1 : 1;
}

/**
 * What waits for one person (ADR-0015 D2): the engine's work items and what modules add as work
 * sources. Items are private to a project, so each of the person's projects is read in its own scope, the seat a request of theirs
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

  /**
   * The ball in court on one project: the first `want` records that wait for any company and that
   * the viewer may open, each with the companies it waits for.
   */
  async ballInCourt(
    viewer: NotificationViewer,
    projectId: string,
    want: number,
  ): Promise<readonly CourtItem[]> {
    const now = this.deps.clock.now();
    const seats = await this.seats(viewer, projectId);
    const held = await firstVisible(
      want,
      async (after, limit) => {
        const found = await this.held(seats, after, limit);
        const last = found.at(-1);
        const shown = await this.visible(viewer, found.map(asShown), now);
        const held = new Map(found.map((item) => [item.id, item]));
        return {
          items: shown.map((item) => ({
            ...item,
            holderOrgIds: held.get(item.id)?.holderOrgIds ?? [],
            holderUsers: held.get(item.id)?.holderUsers ?? [],
          })),
          next: found.length === limit && last ? { dueAt: last.dueAt, id: last.id } : null,
        };
      },
      (item) => `${item.record.type}:${item.record.id}`,
    );
    const names = await this.companyNames(
      viewer,
      seats,
      held.flatMap((item) => item.holderOrgIds),
    );
    // The reader's own colleagues, by the company of the seat they read this project from.
    const own = new Set(seats.map((seat) => seat.principal.orgId));
    const colleagues = held.map((item) =>
      item.holderUsers.filter((holder) => own.has(holder.organisationId)),
    );
    const people = await this.personNames(
      seats,
      colleagues.flat().map((holder) => holder.userId),
    );
    return held.map(({ holderOrgIds, holderUsers: _holderUsers, ...item }, at) => ({
      ...item,
      holders: holderOrgIds.flatMap((id) => names.get(id) ?? []),
      people: (colleagues[at] ?? []).flatMap((holder) => people.get(holder.userId) ?? []).sort(),
    }));
  }

  private async personNames(
    seats: readonly SeatPrincipal[],
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    const [seat] = seats;
    if (seat === undefined || ids.length === 0) return new Map();
    const rows = await this.deps.database.withScope(seat.scope, (tx) =>
      tx
        .select({ id: users.id, name: users.displayName })
        .from(users)
        .where(inArray(users.id, [...new Set(ids)])),
    );
    return new Map(rows.map(({ id, name }) => [id, name]));
  }

  /** One page of what any company holds, in working order. */
  private async held(
    seats: readonly SeatPrincipal[],
    after: WorkItemPosition | undefined,
    limit: number,
  ): Promise<readonly HeldCandidate[]> {
    const recordTypes = this.recordTypes();
    const sources = this.deps.workSources.filter((source) =>
      recordTypes.includes(source.recordType),
    );
    const found: HeldCandidate[] = [];
    for (const seat of seats) {
      await this.deps.database.withScope(seat.scope, async (tx) => {
        const query = { recordTypes, after, limit };
        const steps = await openRecordSteps(tx, query);
        found.push(...steps.map(asHeld));
        for (const source of sources) {
          found.push(...(await source.held(tx, seat, query)));
        }
      });
    }
    return found.sort(inWorkingOrder).slice(0, limit);
  }

  /** The names of companies, in the reader's language. */
  private async companyNames(
    viewer: NotificationViewer,
    seats: readonly SeatPrincipal[],
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    const [seat] = seats;
    if (seat === undefined || ids.length === 0) return new Map();
    const rows = await this.deps.database.withScope(seat.scope, (tx) =>
      tx
        .select({
          id: organisations.id,
          en: organisations.legalNameEn,
          ar: organisations.legalNameAr,
        })
        .from(organisations)
        .where(inArray(organisations.id, [...new Set(ids)])),
    );
    return new Map(rows.map(({ id, en, ar }) => [id, viewer.locale === 'ar' ? (ar ?? en) : en]));
  }

  private recordTypes(): string[] {
    return [...this.deps.describers.keys()].filter((type) =>
      this.deps.switches.isRecordTypeEnabled(type),
    );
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
  ): Promise<readonly WorkCandidate[]> {
    const recordTypes = this.recordTypes().filter(
      (type) => filters.recordType === undefined || type === filters.recordType,
    );
    const dueBy = [filters.dueBy, filters.overdueOnly ? now.toISOString() : undefined]
      .filter((at) => at !== undefined)
      .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
    const sources = this.deps.workSources.filter((source) =>
      recordTypes.includes(source.recordType),
    );
    const found: WorkCandidate[] = [];
    for (const seat of await this.seats(viewer, filters.project)) {
      await this.deps.database.withScope(seat.scope, async (tx) => {
        const actor = { userId: viewer.userId, organisationId: viewer.organisationId };
        const delegatorIds = await this.deps.delegated.delegatorsOf(tx, actor);
        const query = { recordTypes, after, dueBy, limit };
        const items = await openWorkItems(tx, { ...query, userId: viewer.userId, delegatorIds });
        for (const item of items) {
          // A colleague's item stays in the page when refused, so that paging never stops short.
          const mine =
            item.ownerUserId === viewer.userId ||
            (await this.deps.delegated.mayTake(tx, item, actor, seat.principal));
          found.push(asCandidate(item, mine));
        }
        for (const source of sources) {
          found.push(...(await source.waiting(tx, seat, { after, dueBy, limit })));
        }
      });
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
    candidates: readonly WorkCandidate[],
    now: Date,
  ): Promise<readonly MyWorkItem[]> {
    const items = candidates.filter((item) => item.actionable);
    const records = await visibleRecords(this.deps, viewer, items);
    return items.flatMap((item) => {
      const record = records.get(`${item.recordType}:${item.recordId}`);
      if (record === undefined) return [];
      const { id, projectId, kind, dueAt, recordType, recordId, createdAt } = item;
      return [
        {
          id,
          projectId,
          kind,
          dueAt,
          overdue: dueAt !== null && Date.parse(dueAt) < now.getTime(),
          since: new Date(createdAt),
          record: { ...presentationOf(record), type: recordType, id: recordId },
        },
      ];
    });
  }
}
