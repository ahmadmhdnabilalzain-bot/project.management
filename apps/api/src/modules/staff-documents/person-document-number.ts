import type { ColumnEncryption } from '../../platform/crypto/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

/**
 * The number of a person's document (passport, Emirates ID, permit): S3. It is stored sealed under
 * the person's data key and, beside it, as a mask made here. No caller supplies a mask.
 */

const VISIBLE_AT_MOST = 4;
const HIDDEN = '••••';

/** Four dots and the last characters: at most four, and never more than half of the number. */
/**
 * The idempotency fingerprint is a stored hash of the body. A document number beside guessable
 * dates could be found from it, so the hash covers the mask only.
 */
export const withMaskedNumber = <T extends { number?: string | null | undefined }>(body: T) =>
  typeof body.number === 'string' ? { ...body, number: maskDocumentNumber(body.number) } : body;

export function maskDocumentNumber(number: string): string {
  const characters = Array.from(number);
  const visible = Math.min(VISIBLE_AT_MOST, Math.floor(characters.length / 2));
  return HIDDEN + characters.slice(characters.length - visible).join('');
}

/** Where the sealed value lives: what the envelope is bound to. */
export const documentNumberBinding = (documentId: string) => ({
  table: 'person_document',
  column: 'number_enc',
  rowId: documentId,
});

export interface DocumentNumberOwner {
  /** `person_record.id`: whose data key seals the number. */
  readonly personId: string;
  readonly documentId: string;
}

/**
 * The two columns to store. The transaction must be scoped to the holding company; the
 * person's key is made on first use.
 */
export async function sealDocumentNumber(
  encryption: ColumnEncryption,
  transaction: TenantTransaction,
  { personId, documentId, number }: DocumentNumberOwner & { readonly number: string },
): Promise<{ readonly numberEnc: Uint8Array; readonly numberMask: string }> {
  const numberEnc = await encryption.encryptText(transaction, {
    subjectId: personId,
    text: number,
    binding: documentNumberBinding(documentId),
  });
  return { numberEnc, numberMask: maskDocumentNumber(number) };
}
