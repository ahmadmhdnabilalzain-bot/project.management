/** The register, one transmittal and its receipts, as the caller's company holds them. */
import {
  type ListTransmittalsQuery,
  PROBLEM_CODES,
  type Transmittal,
  type TransmittalDetail,
} from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import type { TransmittalAccess } from './transmittal.access.js';
import { toTransmittal } from './transmittal.mapper.js';
import type { TransmittalRepository, TransmittalRow } from './transmittal.repository.js';
import { TRANSMITTAL_RECORD_TYPE } from './transmittal.schema.js';

/** Rows read per query while a page is filled; above the largest page. */
const BATCH = 201;

export interface TransmittalReader {
  readonly tenantId: string;
  readonly userId: string;
  readonly orgId: string;
  readonly suspended: boolean;
  readonly projectId: string;
  readonly access: TransmittalAccess;
}

export interface TransmittalServiceDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly repository: TransmittalRepository;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Pick<Clock, 'now'>;
}

const notFound = () => new DomainError(PROBLEM_CODES.notFound, 404, 'No such transmittal.');

export class TransmittalService {
  constructor(private readonly deps: TransmittalServiceDependencies) {}

  /** Rows outside the reader's limits are skipped, so a page is short only when the log ends. */
  list(
    reader: TransmittalReader,
    query: ListTransmittalsQuery,
    from: InstantPosition | undefined,
  ): Promise<{ items: Transmittal[]; next: InstantPosition | null }> {
    const { repository } = this.deps;
    const { limit } = query;
    return this.inScope(reader, async (tx) => {
      const visible: TransmittalRow[] = [];
      let after = from;
      for (;;) {
        const page = await repository.page(tx, reader.projectId, {
          origin: query['filter[origin]'],
          trigger: query['filter[trigger]'],
          submittalId: query['filter[submittalId]'],
          after,
          limit: BATCH,
        });
        const scopesOf = await this.scopes(tx, page);
        visible.push(...page.filter((row) => reader.access.mayView(scopesOf(row.id))));
        const end = page.at(-1);
        after = end && { at: end.cursorAt, id: end.id };
        if (visible.length > limit || page.length < BATCH) break;
      }
      const shown = visible.slice(0, limit);
      const recipients = await repository.recipients(
        tx,
        shown.map((row) => row.id),
      );
      const last = shown.at(-1);
      return {
        items: shown.map((row) => toTransmittal(row, recipients)),
        next: visible.length > limit && last ? { at: last.cursorAt, id: last.id } : null,
      };
    });
  }

  /** A recipient's first look is written here (R-38); a suspended company only reads. */
  get(reader: TransmittalReader, id: string): Promise<TransmittalDetail> {
    return this.inScope(reader, async (tx) => {
      await this.find(tx, reader, id);
      if (!reader.suspended) {
        await this.deps.repository.markViewed(tx, id, reader.orgId, this.deps.clock.now());
      }
      return this.detail(tx, reader, id);
    });
  }

  acknowledge(reader: TransmittalReader, id: string): Promise<TransmittalDetail> {
    const { repository, audit, clock } = this.deps;
    return this.inScope(reader, async (tx) => {
      const row = await this.find(tx, reader, id);
      const recipients = await repository.recipients(tx, [id]);
      const addressed = recipients.some((entry) => entry.organisationId === reader.orgId);
      if (!addressed || !reader.access.mayAcknowledge((await this.scopes(tx, [row]))(row.id))) {
        throw new DomainError(PROBLEM_CODES.forbidden, 403, 'You may not acknowledge this.');
      }
      const at = clock.now();
      await repository.markViewed(tx, id, reader.orgId, at);
      const written = await repository.acknowledge(tx, id, reader.orgId, {
        userId: reader.userId,
        at,
      });
      if (written) {
        await audit.record(tx, {
          actorType: 'user',
          actorId: reader.userId,
          action: 'transmittal.acknowledged',
          recordType: TRANSMITTAL_RECORD_TYPE,
          recordId: id,
          after: {},
        });
      }
      return this.detail(tx, reader, id);
    });
  }

  private inScope<T>(reader: TransmittalReader, work: (tx: TenantTransaction) => Promise<T>) {
    const { tenantId, projectId, orgId, userId } = reader;
    // The database refuses an acknowledgement in any other person's name.
    const principalKeys = [`user:${userId}`];
    return this.deps.database.withScope(
      { tenantId, projectId, partyOrgId: orgId, principalKeys },
      work,
    );
  }

  /** One the reader's company does not hold, or outside their limits, does not exist for them. */
  private async find(
    tx: TenantTransaction,
    reader: TransmittalReader,
    id: string,
  ): Promise<TransmittalRow> {
    const [row] = await this.deps.repository.page(tx, reader.projectId, { id, limit: 1 });
    if (row === undefined) throw notFound();
    const scopesOf = await this.scopes(tx, [row]);
    if (!reader.access.mayView(scopesOf(row.id))) throw notFound();
    return row;
  }

  private async scopes(tx: TenantTransaction, rows: readonly TransmittalRow[]) {
    const found = await this.deps.repository.itemScopes(
      tx,
      rows.map((row) => row.id),
    );
    return (id: string) => found.filter((scope) => scope.transmittalId === id);
  }

  /** For a writer too: what it answers with is what the reader would see. */
  async detail(
    tx: TenantTransaction,
    reader: TransmittalReader,
    id: string,
  ): Promise<TransmittalDetail> {
    const { repository } = this.deps;
    const row = await this.find(tx, reader, id);
    const recipients = await repository.recipients(tx, [id]);
    const own = recipients.find((entry) => entry.organisationId === reader.orgId);
    return {
      ...toTransmittal(row, recipients),
      items: await repository.items(tx, id),
      canAcknowledge:
        own?.acknowledgedAt === null &&
        reader.access.mayAcknowledge((await this.scopes(tx, [row]))(id)),
    };
  }
}
