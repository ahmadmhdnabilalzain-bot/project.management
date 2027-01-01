import { INSTRUCTION_KINDS } from '@pm/contracts';
import { and, asc, eq, gt, inArray, ne } from 'drizzle-orm';
import type { ConsumerDefinition } from '../../../platform/events/consumers/define-consumer.js';
import {
  SHARE_BATCH_SIZE,
  shareOnActivationConsumer,
  type ShareOnActivationDependencies,
  type SharedRecords,
} from '../share-on-activation.js';
import { correspondence, CORRESPONDENCE_RECORD_TYPE } from './correspondence.schema.js';

export const SHARE_INSTRUCTIONS_ON_ACTIVATION_CONSUMER =
  'document-control.share-instructions-on-activation';

/** Only instructions: a letter or a memo is read by the companies it names and no other. */
const instructions: SharedRecords = {
  recordType: CORRESPONDENCE_RECORD_TYPE,
  page: (tx, owner, after) =>
    tx
      .select({ id: correspondence.id })
      .from(correspondence)
      .where(
        and(
          eq(correspondence.ownerOrgId, owner),
          inArray(correspondence.kind, [...INSTRUCTION_KINDS]),
          ne(correspondence.state, 'draft'),
          after === undefined ? undefined : gt(correspondence.id, after),
        ),
      )
      .orderBy(asc(correspondence.id))
      .limit(SHARE_BATCH_SIZE),
  discipline: async (tx, id) => {
    const [row] = await tx
      .select({ code: correspondence.disciplineCode })
      .from(correspondence)
      .where(eq(correspondence.id, id))
      .for('update');
    return row?.code;
  },
};

export const instructionReadersOnActivationConsumer = (
  deps: ShareOnActivationDependencies,
): ConsumerDefinition =>
  shareOnActivationConsumer(deps, {
    name: SHARE_INSTRUCTIONS_ON_ACTIVATION_CONSUMER,
    records: [instructions],
    done: 'Instructions shared with the companies that read them',
  });
