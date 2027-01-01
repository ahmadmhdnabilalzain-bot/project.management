/** The reads of instructions, letters and memos, each through the policy and row security. */
import type { CorrespondenceParties, ListCorrespondenceQuery } from '@pm/contracts';
import { eq } from 'drizzle-orm';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { Database } from '../../../platform/database/database.js';
import { correspondence } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import { peopleOfCompany } from '../people-of-company.js';
import { notFound } from './correspondence.errors.js';
import type {
  Correspondence,
  CorrespondenceAccess,
  CorrespondenceCaller,
  CorrespondenceTarget,
  CorrespondenceThread,
} from './correspondence.model.js';
import type {
  CorrespondenceListRow,
  CorrespondenceRepository,
} from './correspondence.repository.js';
import { mayReceiveSomething } from './correspondence.resource.js';
import { kindsOf, mayReceiveInstruction } from './domain/correspondence-rules.js';

/** Rows read per query while a page is filled; above the largest page. */
const BATCH = 200;

export interface CorrespondenceReaderDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly repository: CorrespondenceRepository;
  readonly clock: Clock;
}

export class CorrespondenceReader {
  constructor(private readonly dependencies: CorrespondenceReaderDependencies) {}

  /** Reading it stamps the recipient's first view, once. */
  async get({
    caller,
    projectId,
    access,
    id,
  }: CorrespondenceTarget): Promise<CorrespondenceThread> {
    return this.inScope(caller, projectId, async (tx) => {
      let record = await this.visible(tx, projectId, access, id);
      const isUnseen = record.firstViewedAt === null && record.state === 'sent';
      // A suspended person reads and writes nothing, so leaves no receipt either.
      if (isUnseen && access.mayAcknowledge(record)) {
        await this.dependencies.repository.lock(tx, id);
        record = await this.visible(tx, projectId, access, id);
        if (record.firstViewedAt === null && record.state === 'sent') {
          await tx
            .update(correspondence)
            .set({ firstViewedAt: this.dependencies.clock.now() })
            .where(eq(correspondence.id, id));
          record = await this.visible(tx, projectId, access, id);
        }
      }
      return this.thread(tx, access, record);
    });
  }

  /** The record with what it answers and what answers it, as far as this person may see them. */
  async thread(
    tx: TenantTransaction,
    access: CorrespondenceAccess,
    record: Correspondence,
  ): Promise<CorrespondenceThread> {
    const { repository } = this.dependencies;
    const repliesTo =
      record.repliesToId === null ? null : await repository.linkedById(tx, record.repliesToId);
    const replies = await repository.repliesTo(tx, record.id);
    return {
      record,
      repliesTo:
        repliesTo !== null && access.mayView(repliesTo.attributes) ? repliesTo.entry : null,
      replies: replies
        .filter(({ attributes }) => access.mayView(attributes))
        .map(({ entry }) => entry),
    };
  }

  /** Who the caller can write to, and the kinds its company writes. */
  async parties(caller: CorrespondenceCaller, projectId: string): Promise<CorrespondenceParties> {
    const { repository } = this.dependencies;
    return this.inScope(caller, projectId, async (tx) => {
      const working = await repository.workingCompanies(tx, projectId);
      const companies: CorrespondenceParties['companies'] = [];
      // In turn: one connection, and a project has a handful of companies.
      for (const [organisationId, { name, partyTypes }] of working) {
        if (organisationId === caller.orgId) continue;
        if (!(await this.hasReceiver(tx, caller.tenantId, projectId, organisationId))) continue;
        companies.push({
          organisationId,
          name,
          mayBeInstructed: mayReceiveInstruction(partyTypes),
        });
      }
      return { companies, kinds: kindsOf(working.get(caller.orgId)?.partyTypes ?? []) };
    });
  }

  /** Rows the policy hides are skipped, so a page is short only when the log ends. */
  async list(
    caller: CorrespondenceCaller,
    projectId: string,
    access: CorrespondenceAccess,
    query: Omit<ListCorrespondenceQuery, 'cursor'>,
    from?: InstantPosition,
  ): Promise<{ readonly items: readonly Correspondence[]; readonly next: InstantPosition | null }> {
    const { repository, clock } = this.dependencies;
    const { limit } = query;
    return this.inScope(caller, projectId, async (tx) => {
      const visible: CorrespondenceListRow[] = [];
      let after = from;
      for (;;) {
        const page = await repository.page(tx, projectId, {
          kinds: query['filter[kind]'],
          states: query['filter[state]'],
          lateOn: query['filter[late]'] === 'true' ? dubaiDateOf(clock.now()) : undefined,
          waitingOn: query['filter[waitingOn]'] === 'me' ? caller.orgId : undefined,
          effect: query['filter[effect]'],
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

  /** Whether somebody of the company can confirm receipt. */
  async hasReceiver(
    tx: TenantTransaction,
    tenantId: string,
    projectId: string,
    organisationId: string,
  ): Promise<boolean> {
    const people = await peopleOfCompany(tx, { tenantId, projectId, organisationId });
    return people.some((person) => mayReceiveSomething(person, projectId));
  }

  inScope<T>(
    caller: CorrespondenceCaller,
    projectId: string,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    return this.dependencies.database.withScope(
      { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId },
      work,
    );
  }

  async visible(
    tx: TenantTransaction,
    projectId: string,
    access: CorrespondenceAccess,
    id: string,
  ): Promise<Correspondence> {
    const record = await this.dependencies.repository.find(tx, projectId, id);
    if (record === null || !access.mayView(record)) throw notFound();
    return record;
  }
}
