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

/** The key of one seal, with the time to write into it. */
export interface SigningKey extends SealKey {
  /** `signedAt` of the seal. From the database clock, never from a caller. */
  readonly signedAt: Date;
}

/**
 * A change or a use that the state of the keys does not allow. The message is written here and
 * holds ids only, so it may be logged.
 */
export class SignatureKeyStateError extends Error {
  override readonly name: string = 'SignatureKeyStateError';
  readonly code: string = 'SEAL_KEY_REQUEST_REFUSED';
}

export class NoActiveSealKeyError extends SignatureKeyStateError {
  override readonly name = 'NoActiveSealKeyError';
  override readonly code = 'SIGNATURE_KEY_UNAVAILABLE';

  constructor() {
    super('The tenant has no active seal key, so nothing can be sealed.');
  }
}

export class SealKeyNotReplacedError extends SignatureKeyStateError {
  override readonly name = 'SealKeyNotReplacedError';
  override readonly code = 'SEAL_KEY_NOT_REPLACED';

  constructor(kid: string, options: { readonly cause: unknown }) {
    super(
      `The key ${kid} is marked as compromised, and no new key could be made: nothing can be sealed. ` +
        'Run the command again once the key store answers.',
    );
    this.cause = options.cause;
  }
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
   * in between. Throws {@link NoActiveSealKeyError}: call {@link ensureActive} first.
   */
  async lockActive(tx: TenantTransaction): Promise<SigningKey> {
    // A rotation that commits while this waits leaves the first statement with no row: its
    // snapshot is older than the new key. The second statement sees it.
    const row =
      (await repository.findActiveForShare(tx)) ?? (await repository.findActiveForShare(tx));
    if (row === undefined) {
      throw new NoActiveSealKeyError();
    }
    return { ...toSealKey(row), signedAt: await repository.databaseClock(tx) };
  }

  /** Any key of the bound tenant, to verify a seal with. */
  async find(tx: TenantTransaction, kid: string): Promise<SealKey | undefined> {
    const row = await repository.findByKid(tx, kid);
    return row === undefined ? undefined : toSealKey(row);
  }

  /** The active key, making one if the tenant has none. */
  async ensureActive(tenantId: string): Promise<SealKey> {
    const { active } = await this.read(tenantId);
    return active === undefined ? this.makeActive(tenantId, null) : toSealKey(active);
  }

  /**
   * Retires the active key and makes a new one. `actorId` is null for the scheduled rotation.
   * With no active key, making one is all there is to do.
   */
  async rotate(tenantId: string, actorId: string | null): Promise<SealKey> {
    const { active: seen } = await this.read(tenantId);
    if (seen === undefined) {
      return this.makeActive(tenantId, actorId);
    }
    const next = await this.prepare(tenantId);
    return this.change(tenantId, async (tx) => {
      const current = await repository.findActiveForUpdate(tx);
      if (current !== undefined && current.kid !== seen.kid) {
        // Somebody else replaced it while the provider made our key: theirs stands.
        return toSealKey(current);
      }
      if (current !== undefined) {
        await repository.markRetired(tx, current.id);
        await this.record(tx, 'signature_key.retired', current, actorId);
      }
      return toSealKey(await this.activate(tx, next, actorId));
    });
  }

  /**
   * The scheduled job: rotates a key that is old enough, and makes the one that a compromise left
   * missing. Undefined when there is nothing to do, as for a tenant that never had a key.
   */
  async rotateIfDue(tenantId: string): Promise<SealKey | undefined> {
    const { active, latestEpoch } = await this.read(tenantId);
    if (active === undefined) {
      return latestEpoch === 0 ? undefined : this.makeActive(tenantId, null);
    }
    const due = new Date(active.createdAt);
    due.setUTCMonth(due.getUTCMonth() + ROTATE_AFTER_MONTHS);
    return this.deps.now() < due ? undefined : this.rotate(tenantId, null);
  }

  /**
   * Marks a key as compromised from `at`, or moves that time earlier, then replaces it if it was
   * the active one. The mark is committed first and needs no key provider: no active key is
   * better than a trusted bad one. The same call again is safe, and makes the key that a failed
   * call could not. Returns the key that seals from now on.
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
    await this.change(tenantId, async (tx) => {
      await this.assertTenant(tx);
      const marked = await repository.findByKid(tx, kid);
      if (marked === undefined) {
        throw new SignatureKeyStateError('The tenant has no seal key with this key id.');
      }
      const before = marked.compromisedAt;
      if (before !== null && at > before) {
        throw new SignatureKeyStateError('A compromise time can be moved earlier only.');
      }
      if (before !== null && at.getTime() === before.getTime()) {
        return;
      }
      await repository.markAsCompromised(tx, marked.id, at);
      await this.record(tx, 'signature_key.compromised', marked, actorId, {
        before: { compromisedAt: before?.toISOString() ?? null },
        after: { compromisedAt: at.toISOString() },
      });
    });
    try {
      const { active } = await this.read(tenantId);
      return active === undefined ? await this.makeActive(tenantId, actorId) : toSealKey(active);
    } catch (cause) {
      throw new SealKeyNotReplacedError(kid, { cause });
    }
  }

  private async assertTenant(tx: TenantTransaction): Promise<void> {
    if (!(await repository.tenantExists(tx))) {
      throw new SignatureKeyStateError('No tenant with this id.');
    }
  }

  /** What is there now. Refuses an unknown tenant before the provider is asked for a key. */
  private read(
    tenantId: string,
  ): Promise<{ active: repository.SignatureKeyRow | undefined; latestEpoch: number }> {
    return this.deps.database.withTenant(tenantId, async (tx) => {
      await this.assertTenant(tx);
      return {
        active: await repository.findActive(tx),
        latestEpoch: await repository.latestEpoch(tx),
      };
    });
  }

  private async makeActive(tenantId: string, actorId: string | null): Promise<SealKey> {
    const next = await this.prepare(tenantId);
    return this.change(tenantId, async (tx) => {
      const made = await repository.findActive(tx);
      return toSealKey(made ?? (await this.activate(tx, next, actorId)));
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
    change: { readonly before?: object; readonly after?: object } = {},
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      ...change,
      actorType: actorId === null ? 'system' : 'user',
      actorId,
      action,
      recordType: 'signature_key',
      recordId: key.id,
    });
    this.deps.logger.info({ tenantId: key.tenantId, kid: key.kid, ...change }, action);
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
