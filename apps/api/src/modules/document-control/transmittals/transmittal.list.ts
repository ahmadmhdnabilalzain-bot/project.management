/** The register as its reader holds it: the screen and the export read it with this one code. */
import type { ListTransmittalsQuery, Transmittal } from '@pm/contracts';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import type { TransmittalAccess } from './transmittal.access.js';
import { toTransmittal } from './transmittal.mapper.js';
import type { TransmittalRepository, TransmittalRow } from './transmittal.repository.js';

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

export interface TransmittalReading {
  readonly database: Pick<Database, 'withScope'>;
  readonly repository: TransmittalRepository;
}

export interface TransmittalPage {
  readonly items: Transmittal[];
  readonly next: InstantPosition | null;
}

export function inReaderScope<T>(
  database: Pick<Database, 'withScope'>,
  { tenantId, projectId, orgId, userId }: TransmittalReader,
  work: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  // The database refuses an acknowledgement in any other person's name.
  const principalKeys = [`user:${userId}`];
  return database.withScope({ tenantId, projectId, partyOrgId: orgId, principalKeys }, work);
}

/** Where every record of each of these transmittals belongs, by transmittal. */
export async function scopesOf(
  tx: TenantTransaction,
  repository: TransmittalRepository,
  rows: readonly TransmittalRow[],
) {
  const found = await repository.itemScopes(
    tx,
    rows.map((row) => row.id),
  );
  return (id: string) => found.filter((scope) => scope.transmittalId === id);
}

/** Rows outside the reader's limits are skipped, so a page is short only when the log ends. */
export function listTransmittals(
  { database, repository }: TransmittalReading,
  reader: TransmittalReader,
  query: ListTransmittalsQuery,
  from?: InstantPosition,
): Promise<TransmittalPage> {
  const { limit } = query;
  return inReaderScope(database, reader, async (tx) => {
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
      const scopes = await scopesOf(tx, repository, page);
      visible.push(...page.filter((row) => reader.access.mayView(scopes(row.id))));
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
