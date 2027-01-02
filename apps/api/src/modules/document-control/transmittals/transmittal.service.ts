/** The register, one transmittal and its receipts, as the caller's company holds them. */
import { type ListTransmittalsQuery, PROBLEM_CODES, type TransmittalDetail } from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import {
  inReaderScope,
  listTransmittals,
  scopesOf,
  type TransmittalReader,
} from './transmittal.list.js';
import { toTransmittal } from './transmittal.mapper.js';
import type { TransmittalRepository, TransmittalRow } from './transmittal.repository.js';
import { TRANSMITTAL_RECORD_TYPE } from './transmittal.schema.js';

export type { TransmittalReader };

export interface TransmittalServiceDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly repository: TransmittalRepository;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Pick<Clock, 'now'>;
}

const notFound = () => new DomainError(PROBLEM_CODES.notFound, 404, 'No such transmittal.');

export class TransmittalService {
  constructor(private readonly deps: TransmittalServiceDependencies) {}

  list(reader: TransmittalReader, query: ListTransmittalsQuery, from?: InstantPosition) {
    return listTransmittals(this.deps, reader, query, from);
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
      if (
        !addressed ||
        !reader.access.mayAcknowledge((await scopesOf(tx, this.deps.repository, [row]))(row.id))
      ) {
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
    return inReaderScope(this.deps.database, reader, work);
  }

  /** One the reader's company does not hold, or outside their limits, does not exist for them. */
  private async find(
    tx: TenantTransaction,
    reader: TransmittalReader,
    id: string,
  ): Promise<TransmittalRow> {
    const [row] = await this.deps.repository.page(tx, reader.projectId, { id, limit: 1 });
    if (row === undefined) throw notFound();
    const scopes = await scopesOf(tx, this.deps.repository, [row]);
    if (!reader.access.mayView(scopes(row.id))) throw notFound();
    return row;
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
    const records = (await scopesOf(tx, repository, [row]))(id);
    const made = await repository.madeFilesOf(tx, id);
    const maySeePack = reader.access.mayViewPack(records);
    return {
      ...toTransmittal(row, recipients),
      items: await repository.items(tx, id),
      sheetAttachmentId: made.sheetAttachmentId,
      packAttachmentId: maySeePack ? made.packAttachmentId : null,
      packFailure: maySeePack ? made.packFailure : null,
      canAcknowledge: own?.acknowledgedAt === null && reader.access.mayAcknowledge(records),
    };
  }
}
