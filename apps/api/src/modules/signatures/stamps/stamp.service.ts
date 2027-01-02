import type {
  AddStampVersion,
  AuthoriseSignatory,
  CreateStamp,
  RevokeStamp,
  Stamp,
} from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import { isUniqueViolation } from '../../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { BytesScan } from '../../attachments/scan/bytes-scan.js';
import { type StampActor, stampScope } from './stamp.actor.js';
import {
  ownAuthority,
  signatoryUnknown,
  stampNeedsSignatory,
  stampNotFound,
  stampPurposeTaken,
  stampStateInvalid,
} from './stamp.errors.js';
import { checkStampImage, type PreparedStampImage, type StampImage } from './stamp-image.js';
import type { StampRepository, StampRow } from './stamp.repository.js';
import { viewStamps } from './stamp.view.js';

export interface StampServiceDeps {
  readonly database: Database;
  readonly repository: StampRepository;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly scanner: BytesScan;
}

/** What a change is made to: the locked stamp, and the instant of the change. */
interface Change {
  readonly tx: TenantTransaction;
  readonly row: StampRow;
  readonly now: Date;
}

const ONE_PER_PURPOSE = 'org_stamp_one_per_purpose';

/**
 * The stamps of one company (design section 9). Every statement runs in the company's scope, so
 * another company's stamp is not there. A change locks the stamp, compares `row_version`, writes
 * and audits in one transaction.
 */
export class StampService {
  constructor(private readonly deps: StampServiceDeps) {}

  list(actor: StampActor): Promise<Stamp[]> {
    return this.inScope(actor, async (tx) =>
      viewStamps(this.deps.repository, tx, await this.deps.repository.stamps(tx)),
    );
  }

  get(actor: StampActor, stampId: string): Promise<Stamp> {
    return this.inScope(actor, (tx) => this.view(tx, stampId));
  }

  candidates(actor: StampActor) {
    return this.inScope(actor, (tx) => this.deps.repository.members(tx, actor.orgId));
  }

  async image(actor: StampActor, stampId: string, versionNo: number): Promise<Buffer> {
    const image = await this.inScope(actor, (tx) =>
      this.deps.repository.image(tx, stampId, versionNo),
    );
    if (image === undefined) throw stampNotFound();
    return image;
  }

  /** The image is checked and scanned before a transaction opens. */
  readImage(actor: StampActor, prepared: PreparedStampImage): Promise<StampImage> {
    const owner = { tenantId: actor.tenantId, ownerId: actor.orgId };
    return checkStampImage(prepared, owner, this.deps.scanner);
  }

  /** Runs in the caller's transaction, which an `Idempotency-Key` owns. */
  async create(
    tx: TenantTransaction,
    actor: StampActor,
    input: CreateStamp,
    image: StampImage,
  ): Promise<Stamp> {
    const owner = { tenantId: actor.tenantId, ownerOrgId: actor.orgId };
    const stampId = await this.deps.repository
      .insertStamp(tx, {
        ...owner,
        purpose: input.purpose,
        name: input.name,
        createdBy: actor.userId,
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error, ONE_PER_PURPOSE)) throw stampPurposeTaken(error);
        throw error;
      });
    await this.writeVersion(tx, actor, stampId, input, image);
    await this.audit(tx, actor, 'stamp.created', stampId, {
      purpose: input.purpose,
      imageSha256: image.sha256,
    });
    return this.view(tx, stampId);
  }

  addVersion(
    actor: StampActor,
    stampId: string,
    expected: number,
    input: AddStampVersion,
    image: StampImage,
  ): Promise<Stamp> {
    return this.change(actor, stampId, expected, async ({ tx, row }) => {
      this.assertOpen(row);
      const versionNo = await this.writeVersion(tx, actor, stampId, input, image);
      await this.audit(tx, actor, 'stamp.version_added', stampId, {
        versionNo,
        imageSha256: image.sha256,
      });
      return {};
    });
  }

  activate(actor: StampActor, stampId: string, expected: number): Promise<Stamp> {
    return this.change(actor, stampId, expected, async ({ tx, row }) => {
      this.assertOpen(row);
      if (row.status !== 'draft') throw stampStateInvalid('it is already in use');
      const versions = await this.deps.repository.versions(tx);
      if (!versions.some((v) => v.stampId === stampId && v.status === 'current')) {
        throw stampStateInvalid('it has no version to use');
      }
      const signatories = await this.deps.repository.signatories(tx);
      if (!signatories.some((s) => s.stampId === stampId)) throw stampNeedsSignatory();
      await this.audit(tx, actor, 'stamp.activated', stampId, {});
      return { status: 'active' };
    });
  }

  /** The first administrator asks; a second one, asking too, revokes (design section 9.3). */
  revoke(actor: StampActor, stampId: string, expected: number, input: RevokeStamp): Promise<Stamp> {
    return this.change(actor, stampId, expected, async ({ tx, row, now }) => {
      if (row.status === 'revoked') throw stampStateInvalid('it is already revoked');
      if (row.revokeRequestedBy === null) {
        const from = this.effectiveFrom(input, now);
        await this.audit(tx, actor, 'stamp.revocation_requested', stampId, {
          reason: input.reason,
          effectiveFrom: from.toISOString(),
        });
        return {
          revokeRequestedBy: actor.userId,
          revokeReason: input.reason,
          revokeEffectiveFrom: from,
        };
      }
      if (row.revokeRequestedBy === actor.userId) {
        throw stampStateInvalid('another administrator has to confirm');
      }
      // What was asked is what is done: the second person confirms and changes nothing.
      await this.audit(tx, actor, 'stamp.revoked', stampId, {
        reason: row.revokeReason,
        effectiveFrom: row.revokeEffectiveFrom?.toISOString() ?? null,
        requestedBy: row.revokeRequestedBy,
      });
      return { status: 'revoked', revokedBy: actor.userId };
    });
  }

  revokeVersion(
    actor: StampActor,
    stampId: string,
    expected: number,
    versionNo: number,
    input: RevokeStamp,
  ): Promise<Stamp> {
    return this.change(actor, stampId, expected, async ({ tx, now }) => {
      const versions = await this.deps.repository.versions(tx);
      const version = versions.find((v) => v.stampId === stampId && v.versionNo === versionNo);
      if (version === undefined) throw stampNotFound();
      if (version.status === 'revoked') throw stampStateInvalid('the version is already revoked');
      const from = this.effectiveFrom(input, now);
      await this.deps.repository.revokeVersion(tx, stampId, versionNo, {
        revokeReason: input.reason,
        revokeEffectiveFrom: from,
      });
      await this.audit(tx, actor, 'stamp.version_revoked', stampId, {
        versionNo,
        reason: input.reason,
        effectiveFrom: from.toISOString(),
      });
      return {};
    });
  }

  authorise(
    actor: StampActor,
    stampId: string,
    expected: number,
    input: AuthoriseSignatory,
  ): Promise<Stamp> {
    return this.change(actor, stampId, expected, async ({ tx, row, now }) => {
      this.assertOpen(row);
      if (input.userId === actor.userId) throw ownAuthority();
      const members = await this.deps.repository.members(tx, actor.orgId, input.userId);
      if (members.length === 0) throw signatoryUnknown();
      const live = await this.deps.repository.signatories(tx);
      if (live.some((s) => s.stampId === stampId && s.userId === input.userId)) {
        throw stampStateInvalid('the person is already a signatory');
      }
      await this.deps.repository.insertSignatory(tx, {
        tenantId: actor.tenantId,
        ownerOrgId: actor.orgId,
        stampId,
        userId: input.userId,
        roleLabel: input.roleLabel,
        authorisedBy: actor.userId,
        validFrom: now,
      });
      await this.audit(tx, actor, 'stamp.signatory_added', stampId, { userId: input.userId });
      return {};
    });
  }

  removeSignatory(
    actor: StampActor,
    stampId: string,
    expected: number,
    userId: string,
  ): Promise<Stamp> {
    return this.change(actor, stampId, expected, async ({ tx, now }) => {
      const end = { validTo: now, removedBy: actor.userId };
      const ended = await this.deps.repository.endSignatory(tx, stampId, userId, end);
      if (!ended) throw stampStateInvalid('the person is not a signatory');
      await this.audit(tx, actor, 'stamp.signatory_removed', stampId, { userId });
      return {};
    });
  }

  /** The stamp as it stands in `tx`. */
  async view(tx: TenantTransaction, stampId: string): Promise<Stamp> {
    const rows = await this.deps.repository.stamps(tx, stampId);
    const [stamp] = await viewStamps(this.deps.repository, tx, rows);
    if (stamp === undefined) throw stampNotFound();
    return stamp;
  }

  private inScope<T>(actor: StampActor, work: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    return this.deps.database.withScope(stampScope(actor), work);
  }

  private change(
    actor: StampActor,
    stampId: string,
    expected: number,
    work: (change: Change) => Promise<Partial<StampRow>>,
  ): Promise<Stamp> {
    return this.inScope(actor, async (tx) => {
      const row = await this.deps.repository.lock(tx, stampId);
      if (row === undefined) throw stampNotFound();
      assertRowVersionMatches(expected, row.rowVersion);
      const now = this.deps.clock.now();
      const values = await work({ tx, row, now });
      await this.deps.repository.update(tx, stampId, { ...values, updatedAt: now });
      return this.view(tx, stampId);
    });
  }

  /** A stamp that is revoked, or about to be, takes no new version, signatory or use. */
  private assertOpen(row: StampRow): void {
    if (row.status === 'revoked' || row.revokeRequestedBy !== null) {
      throw stampStateInvalid('it is revoked or its revocation has been asked for');
    }
  }

  private writeVersion(
    tx: TenantTransaction,
    actor: StampActor,
    stampId: string,
    input: AddStampVersion,
    image: StampImage,
  ): Promise<number> {
    const keys = { tenantId: actor.tenantId, ownerOrgId: actor.orgId, stampId };
    return this.deps.repository.addVersion(tx, keys, {
      image: image.bytes,
      imageSha256: image.sha256,
      textEn: input.textEn,
      textAr: input.textAr,
      createdBy: actor.userId,
    });
  }

  /** Only a compromised stamp may be distrusted from before now; none from later. */
  private effectiveFrom(input: RevokeStamp, now: Date): Date {
    if (input.effectiveFrom === undefined) return now;
    const from = new Date(input.effectiveFrom);
    if (from > now || (input.reason !== 'compromised' && from < now)) {
      throw new RequestValidationError([{ path: 'effectiveFrom', message: 'DATE_NOT_ALLOWED' }]);
    }
    return from;
  }

  private async audit(
    tx: TenantTransaction,
    actor: StampActor,
    action: string,
    stampId: string,
    after: Record<string, unknown>,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: actor.userId,
      action,
      recordType: 'org_stamp',
      recordId: stampId,
      after,
    });
  }
}
