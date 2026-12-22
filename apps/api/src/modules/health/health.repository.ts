import { Inject, Injectable } from '@nestjs/common';
import type { DependencyStatus } from '@pm/contracts';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import {
  KEY_STORE,
  type KeyStore,
  keyStoreClients,
} from '../../platform/crypto/key-store/key-store.js';
import { KeyProof } from '../../platform/crypto/key-proof.js';
import { Database } from '../../platform/database/database.js';

/** Raised (and logged) when a dependency does not answer within the readiness bound. */
export class ReadinessTimeoutError extends Error {
  constructor(dependency: string, timeoutMs: number) {
    super(`${dependency} did not answer within ${String(timeoutMs)} ms`);
    this.name = 'ReadinessTimeoutError';
  }
}

/** Probes the infrastructure the service depends on. */
@Injectable()
export class HealthRepository {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @InjectPinoLogger(HealthRepository.name) private readonly logger: PinoLogger,
    @Inject(KEY_STORE) private readonly keyStore: KeyStore,
    @Inject(KeyProof) private readonly keyProof: KeyProof,
  ) {}

  /** The last one-tenant check; undefined where none runs. */
  installationStatus(): DependencyStatus | undefined {
    const status = this.database.installation.status();
    return status === 'unchecked' ? undefined : status;
  }

  /**
   * A failed or hung probe is the expected "down" signal, not an error to
   * propagate: readiness reports it as a 503 within `readinessTimeoutMs` and
   * the cause is logged here.
   */
  checkDatabase(): Promise<DependencyStatus> {
    return this.probe('database', () => this.database.ping());
  }

  /**
   * Undefined where nothing uses the key store. Down also while its keys are not proven to open
   * the installation's data: the proof runs on the first successful contact.
   */
  async checkKeyStore(): Promise<DependencyStatus | undefined> {
    const clients = keyStoreClients(this.keyStore);
    if (clients.length === 0) {
      return undefined;
    }
    return this.probe('keyStore', async () => {
      await Promise.all(
        clients.flatMap(({ use, client }) => [
          client.checkMasterKey(),
          // Signatures are made with the person data token.
          ...(use === 'personData' ? [client.checkSigningMount()] : []),
        ]),
      );
      await this.keyProof.ensure();
    });
  }

  private async probe(
    dependency: 'database' | 'keyStore',
    check: () => Promise<unknown>,
  ): Promise<DependencyStatus> {
    const timeoutMs = this.config.readinessTimeoutMs;
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new ReadinessTimeoutError(dependency, timeoutMs));
      }, timeoutMs);
    });
    try {
      await Promise.race([check(), deadline]);
      return 'up';
    } catch (error) {
      this.logger.error({ err: error, dependency }, 'Readiness check failed');
      return 'down';
    } finally {
      clearTimeout(timer);
    }
  }
}
