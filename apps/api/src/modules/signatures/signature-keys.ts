import { sealPublicJwkSchema, type SealPublicJwk } from '@pm/signature-core';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { KeyPort } from '../../platform/crypto/key-port.js';
import type { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import * as repository from './signature-key.repository.js';

/** Scheduled rotation (design 5.3, product default). */
export const ROTATE_AFTER_MONTHS = 12;

export interface SealKey {
  readonly kid: string;
  readonly publicKey: SealPublicJwk;
  readonly status: repository.SignatureKeyRow['status'];
  readonly createdAt: Date;
  readonly retiredAt: Date | null;
  /** Seals that claim a time after this are not to be trusted. */
  readonly compromisedAt: Date | null;
}

/** A change that the state of the keys does not allow, such as marking an unknown key. */
export class SignatureKeyStateError extends Error {
  override readonly name = 'SignatureKeyStateError';
}

export interface SignatureKeyDependencies {
  readonly database: Pick<Database, 'withTenant'>;
  readonly keyPort: KeyPort;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly now: () => Date;
  readonly logger: { info(details: object, message: string): void };
}

/** A key the provider has made and the table does not hold yet. */
type NextKey = Parameters<typeof repository.insertActive>[1];

/**
 * The seal keys of a tenant: one active, every public key kept (design 5.2 and 5.3). A new key is
 * asked of the provider outside any transaction, so a slow provider holds no lock. The change
 * itself is one transaction with its audit event, under a lock that serialises changes.
 */
export class SignatureKeys {
  constructor(private readonly deps: SignatureKeyDependencies) {}

  /**
   * The key to seal with, held until the caller's transaction ends, so that it cannot be retired
   * in between. Undefined before the first key: call {@link ensureActive} first.
   */
  async lockActive(tx: TenantTransaction): Promise<SealKey | undefined> {
    // A rotation that commits while this waits leaves the first statement with no row: its
    // snapshot is older than the new key. The second statement sees it.
    const row =
      (await repository.findActiveForShare(tx)) ?? (await repository.findActiveForShare(tx));
    return row === undefined ? undefined : toSealKey(row);
  }

  /** Any key of the bound tenant, to verify a seal with. */
  async find(tx: TenantTransaction, kid: string): Promise<SealKey | undefined> {
    const row = await repository.findByKid(tx, kid);
    return row === undefined ? undefined : toSealKey(row);
  }

  /** The active key, making the first one if the tenant has none. */
  async ensureActive(tenantId: string): Promise<SealKey> {
    const current = await this.deps.database.withTenant(tenantId, repository.findActive);
    if (current !== undefined) {
      return toSealKey(current);
    }
    const next = await this.prepare(tenantId);
    return this.change(tenantId, async (tx) => {
      const made = await repository.findActive(tx);
      return toSealKey(made ?? (await this.activate(tx, next, null)));
    });
  }

  /** Retires the active key and makes a new one. `actorId` is null for the scheduled rotation. */
  async rotate(tenantId: string, actorId: string | null): Promise<SealKey> {
    const seen = await this.ensureActive(tenantId);
    const next = await this.prepare(tenantId);
    return this.change(tenantId, async (tx) => {
      const current = await repository.findActive(tx);
      if (current?.kid !== seen.kid) {
        // Somebody else replaced it while the provider made our key: theirs stands.
        return this.required(current);
      }
      await repository.markRetired(tx, current.id, this.deps.now());
      await this.record(tx, 'signature_key.retired', current, actorId);
      return toSealKey(await this.activate(tx, next, actorId));
    });
  }

  /** The scheduled job: rotates only a key that is old enough. Undefined when none was due. */
  async rotateIfDue(tenantId: string): Promise<SealKey | undefined> {
    const current = await this.deps.database.withTenant(tenantId, repository.findActive);
    if (current === undefined) {
      return undefined;
    }
    const due = new Date(current.createdAt);
    due.setUTCMonth(due.getUTCMonth() + ROTATE_AFTER_MONTHS);
    return this.deps.now() < due ? undefined : this.rotate(tenantId, null);
  }

  /**
   * Marks a key as compromised from `at`, and replaces it if it was the active one. Returns the
   * key that seals from now on.
   */
  async markCompromised(
    tenantId: string,
    kid: string,
    at: Date,
    actorId: string | null,
  ): Promise<SealKey> {
    if (at > this.deps.now()) {
      throw new SignatureKeyStateError('A key cannot be compromised at a time still to come.');
    }
    const next = await this.prepare(tenantId);
    return this.change(tenantId, async (tx) => {
      const marked = await repository.findByKid(tx, kid);
      if (marked === undefined || marked.status === 'compromised') {
        throw new SignatureKeyStateError(`No seal key ${kid} that can be marked as compromised.`);
      }
      await repository.markAsCompromised(tx, marked.id, at);
      await this.record(tx, 'signature_key.compromised', marked, actorId);
      return marked.status === 'active'
        ? toSealKey(await this.activate(tx, next, actorId))
        : this.required(await repository.findActive(tx));
    });
  }

  private async prepare(tenantId: string): Promise<NextKey> {
    const epoch = (await this.deps.database.withTenant(tenantId, repository.latestEpoch)) + 1;
    const kid = `seal.${tenantId.toLowerCase()}.${String(epoch)}`;
    const raw = await this.deps.keyPort.publicKey(kid);
    const jwk = sealPublicJwkSchema.parse({
      kty: 'OKP',
      crv: 'Ed25519',
      x: Buffer.from(raw).toString('base64url'),
    });
    return {
      tenantId,
      epoch,
      kid,
      publicKey: jwk.x,
      providerRef: this.deps.keyPort.providerId,
    };
  }

  private change<T>(tenantId: string, fn: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    return this.deps.database.withTenant(tenantId, async (tx) => {
      await repository.lockChanges(tx, tenantId);
      return fn(tx);
    });
  }

  private async activate(
    tx: TenantTransaction,
    next: NextKey,
    actorId: string | null,
  ): Promise<repository.SignatureKeyRow> {
    const row = await repository.insertActive(tx, { ...next, createdAt: this.deps.now() });
    await this.record(tx, 'signature_key.created', row, actorId);
    return row;
  }

  private async record(
    tx: TenantTransaction,
    action: string,
    key: repository.SignatureKeyRow,
    actorId: string | null,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: actorId === null ? 'system' : 'user',
      actorId,
      action,
      recordType: 'signature_key',
      recordId: key.id,
    });
    this.deps.logger.info({ tenantId: key.tenantId, kid: key.kid }, action);
  }

  private required(row: repository.SignatureKeyRow | undefined): SealKey {
    if (row === undefined) {
      throw new SignatureKeyStateError('The tenant has no active seal key.');
    }
    return toSealKey(row);
  }
}

function toSealKey(row: repository.SignatureKeyRow): SealKey {
  return {
    kid: row.kid,
    publicKey: { kty: 'OKP', crv: 'Ed25519', x: row.publicKey },
    status: row.status,
    createdAt: row.createdAt,
    retiredAt: row.retiredAt,
    compromisedAt: row.compromisedAt,
  };
}
