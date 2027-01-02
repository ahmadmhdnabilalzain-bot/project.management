/** A company's own distribution lists. Row security shows it no other company's. */
import { type DistributionList, PROBLEM_CODES, type SaveDistributionList } from '@pm/contracts';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import {
  distributionListMembers,
  distributionLists,
  organisations,
  participants,
} from '../../../platform/database/schema/index.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { Clock } from '../../../platform/events/clock.js';
import { assertAddressable } from './addressees.js';

export interface ListCaller {
  readonly tenantId: string;
  readonly userId: string;
  readonly orgId: string;
  readonly projectId: string;
  readonly scope: RequestScope;
}

export interface DistributionListDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Pick<Clock, 'now'>;
}

type Row = typeof distributionLists.$inferSelect;
type Action = 'created' | 'changed' | 'retired';

const notFound = () => new DomainError(PROBLEM_CODES.notFound, 404, 'No such distribution list.');

export class DistributionListService {
  constructor(private readonly deps: DistributionListDependencies) {}

  list(caller: ListCaller): Promise<DistributionList[]> {
    return this.inScope(caller, (tx) => this.views(tx, caller));
  }

  create(caller: ListCaller, input: SaveDistributionList): Promise<DistributionList> {
    return this.inScope(caller, async (tx) => {
      await assertAddressable(tx, caller, input.members);
      const id = crypto.randomUUID();
      const { tenantId, projectId, orgId: ownerOrgId, userId } = caller;
      const { members, ...values } = input;
      await tx.insert(distributionLists).values({
        ...values,
        id,
        tenantId,
        projectId,
        ownerOrgId,
        createdBy: userId,
        updatedBy: userId,
      });
      await this.addMembers(tx, caller, id, members);
      await this.record(tx, caller, id, 'created', input);
      return this.view(tx, caller, id);
    });
  }

  update(
    caller: ListCaller,
    id: string,
    version: number,
    input: SaveDistributionList,
  ): Promise<DistributionList> {
    return this.inScope(caller, async (tx) => {
      const row = await this.lock(tx, caller, id, version);
      await assertAddressable(tx, caller, input.members);
      const { members, ...values } = input;
      await this.write(tx, caller, row, values);
      await tx.delete(distributionListMembers).where(eq(distributionListMembers.listId, id));
      await this.addMembers(tx, caller, id, members);
      await this.record(tx, caller, id, 'changed', input);
      return this.view(tx, caller, id);
    });
  }

  retire(caller: ListCaller, id: string, version: number): Promise<void> {
    return this.inScope(caller, async (tx) => {
      const row = await this.lock(tx, caller, id, version);
      await this.write(tx, caller, row, { retiredAt: this.deps.clock.now() });
      await this.record(tx, caller, id, 'retired', {});
    });
  }

  private inScope<T>(caller: ListCaller, work: (tx: TenantTransaction) => Promise<T>) {
    return this.deps.database.withScope(caller.scope, work);
  }

  private async lock(
    tx: TenantTransaction,
    caller: ListCaller,
    id: string,
    version: number,
  ): Promise<Row> {
    const [row] = await tx
      .select()
      .from(distributionLists)
      .where(and(this.live(caller), eq(distributionLists.id, id)))
      .for('update');
    if (row === undefined) throw notFound();
    assertRowVersionMatches(version, row.rowVersion);
    return row;
  }

  private async write(
    tx: TenantTransaction,
    caller: ListCaller,
    row: Row,
    values: Partial<Row>,
  ): Promise<void> {
    await tx
      .update(distributionLists)
      .set({
        ...values,
        rowVersion: row.rowVersion + 1,
        updatedAt: this.deps.clock.now(),
        updatedBy: caller.userId,
      })
      .where(eq(distributionLists.id, row.id));
  }

  private async addMembers(
    tx: TenantTransaction,
    { tenantId, projectId, orgId: ownerOrgId }: ListCaller,
    listId: string,
    members: SaveDistributionList['members'],
  ): Promise<void> {
    await tx
      .insert(distributionListMembers)
      .values(members.map((member) => ({ ...member, listId, tenantId, projectId, ownerOrgId })));
  }

  private record(
    tx: TenantTransaction,
    caller: ListCaller,
    id: string,
    action: Action,
    after: object,
  ): Promise<unknown> {
    return this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action: `distribution_list.${action}`,
      recordType: 'distribution_list',
      recordId: id,
      after: { ...after },
    });
  }

  private live({ projectId }: ListCaller) {
    return and(eq(distributionLists.projectId, projectId), isNull(distributionLists.retiredAt));
  }

  private async view(tx: TenantTransaction, caller: ListCaller, id: string) {
    const [found] = await this.views(tx, caller, id);
    if (found === undefined) throw notFound();
    return found;
  }

  private async views(
    tx: TenantTransaction,
    caller: ListCaller,
    id?: string,
  ): Promise<DistributionList[]> {
    const rows = await tx
      .select()
      .from(distributionLists)
      .where(and(this.live(caller), id === undefined ? undefined : eq(distributionLists.id, id)))
      .orderBy(asc(distributionLists.name), asc(distributionLists.id));
    const members = await tx
      .select({
        listId: distributionListMembers.listId,
        participantId: distributionListMembers.participantId,
        kind: distributionListMembers.kind,
        organisationId: participants.organisationId,
        name: organisations.legalNameEn,
        nameAr: organisations.legalNameAr,
      })
      .from(distributionListMembers)
      .innerJoin(participants, eq(participants.id, distributionListMembers.participantId))
      .innerJoin(organisations, eq(organisations.id, participants.organisationId))
      .where(
        inArray(
          distributionListMembers.listId,
          rows.map((row) => row.id),
        ),
      )
      .orderBy(asc(organisations.legalNameEn), asc(distributionListMembers.participantId));
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      docTypes: row.docTypes as DistributionList['docTypes'],
      disciplines: row.disciplines,
      purposeDefault: row.purposeDefault as DistributionList['purposeDefault'],
      rowVersion: row.rowVersion,
      members: members
        .filter((member) => member.listId === row.id)
        .map(({ listId: _, kind, ...member }) => ({ ...member, kind: kind as 'to' | 'cc' })),
    }));
  }
}
