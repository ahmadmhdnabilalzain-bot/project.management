/**
 * Seals a wage under the person's data key, bound to its row, and opens it again. Nothing else of
 * pay terms is secret to the company's own payroll staff.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { type PayWage, payWageSchema, type SavePayProfile } from '@pm/contracts';
import {
  type ColumnEncryption,
  CRYPTO_ERROR_REASONS,
  CryptoError,
} from '../../platform/crypto/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { NewPayProfileRow, PayProfileRow } from './pay-profile.repository.js';

const TABLE = 'pay_profile';
const COLUMN = 'sealed';

export type WageCipher = Pick<ColumnEncryption, 'encryptText' | 'decryptText'>;

export interface ProfileAuthor {
  readonly tenantId: string;
  readonly ownerOrgId: string;
  readonly actorUserId: string;
}

export async function sealedProfileRow(
  tx: TenantTransaction,
  cipher: WageCipher,
  author: ProfileAuthor,
  person: { readonly workerId: string; readonly personId: string },
  terms: SavePayProfile,
): Promise<NewPayProfileRow> {
  const id = randomUUID();
  const sealed = await cipher.encryptText(tx, {
    subjectId: person.personId,
    text: JSON.stringify(payWageSchema.parse(terms.wage)),
    binding: { table: TABLE, column: COLUMN, rowId: id },
  });
  return {
    id,
    tenantId: author.tenantId,
    ownerOrgId: author.ownerOrgId,
    employerOrgId: author.ownerOrgId,
    workerId: person.workerId,
    personId: person.personId,
    revision: (terms.expectedRevision ?? 0) + 1,
    effectiveFrom: `${terms.effectiveMonth}-01`,
    startDate: terms.startDate,
    endDate: terms.endDate,
    dailyMinutes: terms.dailyMinutes,
    restDay: terms.restDay,
    shiftWorker: terms.shiftWorker,
    unpaidBreakMinutes: terms.unpaidBreakMinutes,
    sealed,
    traceSalt: randomBytes(32).toString('hex'),
    createdBy: author.actorUserId,
  };
}

/** `null` once the person's key was destroyed; every other failure is a fault. */
export async function openWage(
  tx: TenantTransaction,
  cipher: WageCipher,
  row: PayProfileRow,
): Promise<PayWage | null> {
  try {
    const text = await cipher.decryptText(tx, {
      subjectId: row.personId,
      envelope: row.sealed,
      binding: { table: TABLE, column: COLUMN, rowId: row.id },
    });
    return payWageSchema.parse(JSON.parse(text));
  } catch (error) {
    const isErased =
      error instanceof CryptoError && error.reason === CRYPTO_ERROR_REASONS.dataKeyDestroyed;
    if (!isErased) throw error;
    return null;
  }
}
