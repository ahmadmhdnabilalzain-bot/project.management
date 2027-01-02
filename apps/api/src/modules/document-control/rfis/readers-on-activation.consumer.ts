import { and, asc, eq, gt, ne } from 'drizzle-orm';
import { rfiAnswers, rfiEntries, rfis } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ConsumerDefinition } from '../../../platform/events/consumers/define-consumer.js';
import {
  SHARE_BATCH_SIZE,
  shareOnActivationConsumer,
  type ShareOnActivationDependencies,
  type SharedRecords,
} from '../share-on-activation.js';
import { RFI_ANSWER_RECORD_TYPE, RFI_RECORD_TYPE } from './rfi.schema.js';

export const SHARE_RFIS_ON_ACTIVATION_CONSUMER = 'document-control.share-rfis-on-activation';

/** The requests one company has sent. */
const sentBy = (tx: TenantTransaction, owner: string, after: string | undefined) =>
  tx
    .select({ id: rfis.id })
    .from(rfis)
    .where(
      and(
        eq(rfis.ownerOrgId, owner),
        ne(rfis.state, 'draft'),
        after === undefined ? undefined : gt(rfis.id, after),
      ),
    )
    .orderBy(asc(rfis.id))
    .limit(SHARE_BATCH_SIZE);

/** The sent answers of one company that hold files, with the discipline of their request. */
const answersOf = (tx: TenantTransaction, owner: string, after: string | undefined) =>
  tx
    .select({ id: rfiAnswers.id })
    .from(rfiAnswers)
    .innerJoin(rfiEntries, eq(rfiEntries.id, rfiAnswers.id))
    .where(
      and(
        eq(rfiAnswers.ownerOrgId, owner),
        after === undefined ? undefined : gt(rfiAnswers.id, after),
      ),
    )
    .orderBy(asc(rfiAnswers.id))
    .limit(SHARE_BATCH_SIZE);

const SHARED: readonly SharedRecords[] = [
  {
    recordType: RFI_RECORD_TYPE,
    page: sentBy,
    discipline: async (tx, id) => {
      const [row] = await tx
        .select({ code: rfis.disciplineCode })
        .from(rfis)
        .where(eq(rfis.id, id))
        .for('update');
      return row?.code;
    },
  },
  {
    recordType: RFI_ANSWER_RECORD_TYPE,
    page: answersOf,
    discipline: async (tx, id) => {
      const [row] = await tx
        .select({ code: rfis.disciplineCode })
        .from(rfiAnswers)
        .innerJoin(rfis, eq(rfis.id, rfiAnswers.rfiId))
        .where(eq(rfiAnswers.id, id));
      return row?.code;
    },
  },
];

/** The readers of requests and of their answers' files get those sent before they joined. */
export const rfiReadersOnActivationConsumer = (
  deps: ShareOnActivationDependencies,
): ConsumerDefinition =>
  shareOnActivationConsumer(deps, {
    name: SHARE_RFIS_ON_ACTIVATION_CONSUMER,
    records: SHARED,
    done: 'Requests shared with the companies that read them',
  });
