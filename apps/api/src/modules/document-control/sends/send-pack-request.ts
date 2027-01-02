/** Asks for the one file of a hand-over on paper, in the transaction that records the hand-over. */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { requestDocumentRender } from '../../../platform/documents/jobs/request-document-render.js';
import { SEND_PACK, type SendPackData } from '../../../platform/documents/jobs/send-pack.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import { TRANSMITTAL_RECORD_TYPE } from '../transmittals/transmittal.schema.js';

export interface PackOfHandOver {
  readonly projectId: string;
  readonly transmittalId: string;
  readonly transmittalRef: string;
  readonly orgId: string;
  readonly userId: string;
  readonly files: readonly {
    readonly attachmentId: string;
    readonly sha256: string;
    readonly kind: 'sheet' | 'stamped';
  }[];
}

export async function requestSendPack(
  tx: TenantTransaction,
  outbox: Outbox,
  pack: PackOfHandOver,
): Promise<void> {
  // The review sheet is read first, then the stamped documents it speaks of.
  const ordered = [...pack.files].sort(
    (a, b) => Number(a.kind === 'stamped') - Number(b.kind === 'stamped'),
  );
  const data: SendPackData = {
    transmittalRef: pack.transmittalRef,
    files: ordered.map(({ attachmentId, sha256 }) => ({ attachmentId, sha256 })),
  };
  await requestDocumentRender(tx, outbox, {
    projectId: pack.projectId,
    recordType: TRANSMITTAL_RECORD_TYPE,
    recordId: pack.transmittalId,
    template: SEND_PACK,
    causeId: pack.transmittalId,
    causeStepId: pack.transmittalId,
    orgId: pack.orgId,
    userId: pack.userId,
    // The sheet it starts with is English, as projects hold no document language yet.
    locale: 'en',
    theme: { organisation: pack.transmittalRef },
    data,
  });
}
