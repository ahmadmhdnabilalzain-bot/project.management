/**
 * The seal a company's signed review carries: the image of its registered review stamp, for one of
 * the stamp's signatories. Anybody else gets none, and the review is not refused for it.
 */
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { StampRepository } from './stamp.repository.js';

export interface SealedReview {
  readonly organisationId: string;
  readonly userId: string;
  /** What is sealed: the audit record is filed under it. */
  readonly recordType: string;
  readonly recordId: string;
  readonly signedAt: Date;
}

export class RegisteredSeals {
  constructor(
    private readonly audit: AuditWriter,
    private readonly repository: Pick<StampRepository, 'reviewSeal'> = new StampRepository(),
  ) {}

  /** Runs in the decision's transaction, scoped to the signing company: row security shows only its stamps. */
  async sealOf(tx: TenantTransaction, review: SealedReview): Promise<Buffer | undefined> {
    const { organisationId, userId, signedAt } = review;
    const seal = await this.repository.reviewSeal(tx, { organisationId, userId, at: signedAt });
    if (seal === undefined) return undefined;
    // Filed under the sealed record: the audit log keeps `after` only as a hash, so the record is
    // what stays readable. The picture itself stays with the document's snapshot.
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: userId,
      action: 'stamp.seal_drawn',
      recordType: review.recordType,
      recordId: review.recordId,
      after: { stampId: seal.stampId, versionNo: seal.versionNo, imageSha256: seal.imageSha256 },
    });
    return seal.image;
  }
}
