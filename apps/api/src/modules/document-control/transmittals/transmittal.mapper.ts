import type { Transmittal } from '@pm/contracts';
import type { RecipientRow, TransmittalRow } from './transmittal.repository.js';

const instant = (at: Date | null): string | null => at?.toISOString() ?? null;

export function toTransmittal(
  row: TransmittalRow,
  recipients: readonly RecipientRow[],
): Transmittal {
  return {
    id: row.id,
    ref: row.ref,
    purpose: row.purpose as Transmittal['purpose'],
    state: row.state as Transmittal['state'],
    origin: row.origin as Transmittal['origin'],
    trigger: row.trigger as Transmittal['trigger'],
    from: { organisationId: row.fromOrgId, name: row.fromName, nameAr: row.fromNameAr },
    issuedAt: instant(row.issuedAt),
    responseRequiredBy: row.responseRequiredBy,
    correctsTransmittalId: row.correctsTransmittalId,
    submittal:
      row.submittalId === null || row.revisionNo === null
        ? null
        : {
            id: row.submittalId,
            ref: row.submittalRef,
            titleEn: row.titleEn,
            titleAr: row.titleAr,
            revisionNo: row.revisionNo,
          },
    recipients: recipients
      .filter((recipient) => recipient.transmittalId === row.id)
      .map((recipient) => ({
        organisationId: recipient.organisationId,
        name: recipient.name,
        nameAr: recipient.nameAr,
        kind: recipient.kind as 'to' | 'cc',
        deliveredAt: instant(recipient.deliveredAt),
        firstViewedAt: instant(recipient.firstViewedAt),
        acknowledgedAt: instant(recipient.acknowledgedAt),
      })),
  };
}
