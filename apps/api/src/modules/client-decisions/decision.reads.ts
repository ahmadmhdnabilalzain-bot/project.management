/**
 * What other screens are told about decisions (design §5.1): the summary of the log, what a
 * company has to decide, and the decisions about one record. Every read is the viewer's own:
 * row security and the viewer's role decide which decisions are counted at all.
 */
import type {
  DecisionCategory,
  DecisionLinkKind,
  DecisionState,
  DecisionSummary,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import { CalendarService, DrizzleCalendarSettings } from '../../platform/calendar/index.js';
import { workingDayOnOrBefore } from '../../platform/calendar/working-calendar.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { decisionAccess } from './decision.access.js';
import { daysLate, declaredSlipDays } from './decision.mapper.js';
import type { Decision, DecisionAccess, DecisionAttributes } from './decision.model.js';
import type { DecisionRepository } from './decision.repository.js';
import { asSentTo } from './decision.sent-version.js';
import type { DecisionDependencies } from './decision.service.js';
import { type Moment, recentlySince, summarise } from './decision.summary.js';

export const MAX_WAITING_ROWS = 100;

export interface WaitingQuery {
  readonly projectId: string;
  /** `mine` keeps only what this person may answer; `organisation` all their company must. */
  readonly scope: 'mine' | 'organisation';
  readonly limit: number;
}

export interface WaitingDecision {
  readonly decisionId: string;
  readonly ref: string | null;
  readonly titleEn: string | null;
  readonly titleAr: string | null;
  readonly category: DecisionCategory;
  readonly dueOn: string;
  readonly daysLate: number;
  readonly overdue: boolean;
  readonly declaredSlipDays: number;
  readonly effectBasis: 'declared';
  readonly criticalToHandover: boolean;
  readonly hasCostIfLate: boolean;
  readonly affectedOrgId: string;
  readonly raisedByOrgId: string;
}

/** The figures of the log and the undecided decisions due first, from one reading. */
export interface DecisionBoard {
  readonly summary: DecisionSummary;
  readonly rows: readonly WaitingDecision[];
  /** More open decisions may be seen than `rows` holds. */
  readonly hasMore: boolean;
}

export interface RecordRef {
  readonly projectId: string;
  readonly kind: DecisionLinkKind;
  readonly id: string;
}

export interface RecordDecision {
  readonly decisionId: string;
  readonly ref: string | null;
  readonly status: DecisionState;
  readonly dueOn: string;
  readonly overdue: boolean;
}

type Dependencies = Pick<DecisionDependencies, 'database' | 'calendar' | 'clock'> & {
  readonly repository: DecisionRepository;
};

/** What the viewer may read; `all` means nothing of the project is held back from them. */
interface Among {
  readonly readable: readonly DecisionAttributes[];
  readonly all: boolean;
}

interface Read extends Moment {
  readonly tx: TenantTransaction;
  readonly access: DecisionAccess;
  /** The viewer's company: it reads the version last sent to it. */
  readonly orgId: string;
}

function toWaiting(decision: Decision, at: Moment): WaitingDecision {
  const late = daysLate(decision, at);
  return {
    decisionId: decision.id,
    ref: decision.ref,
    titleEn: decision.titleEn,
    titleAr: decision.titleAr,
    category: decision.category as DecisionCategory,
    dueOn: decision.dueOn,
    daysLate: late,
    overdue: late > 0,
    declaredSlipDays: declaredSlipDays(decision, late),
    effectBasis: 'declared',
    criticalToHandover: decision.criticalToHandover,
    hasCostIfLate: decision.hasCostIfLate,
    affectedOrgId: decision.affectedOrgId,
    raisedByOrgId: decision.ownerOrgId,
  };
}

export function buildClientDecisions(
  database: Dependencies['database'],
  repository: DecisionRepository,
  clock: Dependencies['clock'],
): ClientDecisions {
  const calendars = new CalendarService(new DrizzleCalendarSettings());
  return new ClientDecisions({
    database,
    repository,
    calendar: (tx) => calendars.forTenant(tx),
    clock,
  });
}

export class ClientDecisions {
  constructor(private readonly dependencies: Dependencies) {}

  summary(viewer: Principal, projectId: string): Promise<DecisionSummary> {
    return this.reading(viewer, projectId, async (read) => {
      const facts = await this.dependencies.repository.readingFacts(read.tx, projectId, read.orgId);
      const readable = facts.filter((fact) => read.access.mayView(fact));
      return this.figures(read, projectId, { readable, all: readable.length === facts.length });
    });
  }

  /** Every open decision the viewer may read, whoever has to take it, with the figures. */
  board(viewer: Principal, projectId: string, limit: number): Promise<DecisionBoard> {
    return this.reading(viewer, projectId, async (read) => {
      const facts = await this.dependencies.repository.readingFacts(read.tx, projectId, read.orgId);
      const readable = facts.filter((fact) => read.access.mayView(fact));
      const among = { readable, all: readable.length === facts.length };
      // One row more than is listed says whether another waits.
      const rows = await this.openRows(read, projectId, among, limit + 1);
      return {
        summary: await this.figures(read, projectId, among),
        rows: rows.slice(0, limit).map((decision) => toWaiting(decision, read)),
        hasMore: rows.length > limit,
      };
    });
  }

  waiting(viewer: Principal, query: WaitingQuery): Promise<readonly WaitingDecision[]> {
    const { repository } = this.dependencies;
    return this.reading(viewer, query.projectId, async (read) => {
      const facts = await repository.readingFacts(read.tx, query.projectId, read.orgId);
      const usable = facts.filter(
        (fact) =>
          read.access.mayView(fact) && (query.scope !== 'mine' || read.access.mayAnswer(fact)),
      );
      const rows = await this.openRows(
        read,
        query.projectId,
        { readable: usable, all: usable.length === facts.length },
        Math.min(query.limit, MAX_WAITING_ROWS),
        { mine: 'true' },
      );
      return rows.map((decision) => toWaiting(decision, read));
    });
  }

  forRecord(viewer: Principal, record: RecordRef): Promise<readonly RecordDecision[]> {
    const { repository } = this.dependencies;
    return this.reading(viewer, record.projectId, async (read) => {
      const rows = await repository.referring(read.tx, record, read.orgId);
      return rows
        .map((row) => asSentTo(row, read.orgId))
        .filter((decision) => read.access.mayView(decision))
        .map((decision) => ({
          decisionId: decision.id,
          ref: decision.ref,
          status: decision.status as DecisionState,
          dueOn: decision.dueOn,
          overdue: decision.status !== 'decided' && daysLate(decision, read) > 0,
        }));
    });
  }

  private async figures(read: Read, projectId: string, among: Among): Promise<DecisionSummary> {
    const standing = await this.dependencies.repository.standing(
      read.tx,
      projectId,
      recentlySince(read.now),
      read.orgId,
      among.all ? undefined : among.readable,
    );
    return summarise(
      standing.map((decision) => asSentTo(decision, read.orgId)),
      read,
    );
  }

  /** The open decisions among those named, the earliest due date first. */
  private async openRows(
    read: Read,
    projectId: string,
    among: Among,
    limit: number,
    narrow: { readonly mine?: 'true' } = {},
  ): Promise<readonly Decision[]> {
    const rows = await this.dependencies.repository.page(
      read.tx,
      projectId,
      { status: 'open', ...narrow },
      read.orgId,
      undefined,
      limit,
      workingDayOnOrBefore(read.calendar, dubaiDateOf(read.now)),
      among.all ? undefined : among.readable,
    );
    return rows.map((decision) => asSentTo(decision, read.orgId));
  }

  private reading<T>(
    viewer: Principal,
    projectId: string,
    work: (read: Read) => Promise<T>,
  ): Promise<T> {
    const { database, calendar, clock } = this.dependencies;
    return database.withScope(
      { tenantId: viewer.tenantId, projectId, partyOrgId: viewer.orgId },
      async (tx) =>
        work({
          tx,
          access: decisionAccess(viewer, projectId),
          orgId: viewer.orgId,
          calendar: await calendar(tx),
          now: clock.now(),
        }),
    );
  }
}
