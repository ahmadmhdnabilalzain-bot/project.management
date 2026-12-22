import { Global, Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { Database } from '../database/database.js';
import { isSingleTenantProfile } from '../installation/index.js';
import { ColumnEncryption } from './column-encryption.js';
import { loadEscrowSealer } from './escrow.js';
import { createKeyPort } from './key-port.factory.js';
import { KEY_PORT } from './crypto.tokens.js';
import type { KeyPort } from './key-port.js';
import { KeyProof, proveInstallationKeys } from './key-proof.js';
import { createKeyStore, KEY_STORE, type KeyStore } from './key-store/key-store.js';
import { KeyStoreLifecycle } from './key-store/key-store.lifecycle.js';
import { DrizzlePersonDataKeyStore } from './person-data-key-store.js';
import { PersonDataKeys } from './person-data-keys.js';
import { PersonKeyUpkeep } from './person-key-upkeep.js';

/**
 * The platform crypto module: the key port, per-person data keys and column encryption.
 * Global, like numbering and audit: record modules inject `ColumnEncryption` and `PersonDataKeys`
 * and call them inside their own transaction. The key port is built once at start-up, so a
 * production deployment with the development adapter fails to boot (`createKeyPort`).
 *
 * Loggers come from factories, not `@InjectPinoLogger`, so module import order does not matter
 * (as in `NumberingModule`).
 */
@Global()
@Module({
  providers: [
    {
      provide: KEY_STORE,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): KeyStore => createKeyStore(config.keyStore),
    },
    {
      provide: KeyStoreLifecycle,
      inject: [KEY_STORE, PinoLogger],
      useFactory: (keyStore: KeyStore, logger: PinoLogger): KeyStoreLifecycle => {
        logger.setContext(KeyStoreLifecycle.name);
        return new KeyStoreLifecycle(keyStore, logger);
      },
    },
    {
      provide: KEY_PORT,
      inject: [APP_CONFIG, KEY_STORE],
      useFactory: (config: AppConfig, keyStore: KeyStore): KeyPort =>
        createKeyPort(config, keyStore),
    },
    {
      provide: PersonDataKeys,
      inject: [APP_CONFIG, KEY_PORT, KeyProof, PinoLogger],
      useFactory: (
        config: AppConfig,
        keyPort: KeyPort,
        proof: KeyProof,
        logger: PinoLogger,
      ): PersonDataKeys => {
        logger.setContext(PersonDataKeys.name);
        return new PersonDataKeys(keyPort, new DrizzlePersonDataKeyStore(), logger, {
          escrow: loadEscrowSealer(config.crypto.escrowKeyFile),
          beforeNewKey: () => {
            proof.assertProven();
          },
        });
      },
    },
    {
      provide: ColumnEncryption,
      inject: [PersonDataKeys, PinoLogger],
      useFactory: (keys: PersonDataKeys, logger: PinoLogger): ColumnEncryption => {
        logger.setContext(ColumnEncryption.name);
        return new ColumnEncryption(keys, logger);
      },
    },
    {
      provide: KeyProof,
      inject: [APP_CONFIG, Database, KEY_PORT, PinoLogger],
      useFactory: (
        config: AppConfig,
        database: Database,
        keyPort: KeyPort,
        logger: PinoLogger,
      ): KeyProof => {
        logger.setContext(KeyProof.name);
        // Its own services: the shared ones ask this proof before they wrap a key.
        const keys = new PersonKeyUpkeep(keyPort, new DrizzlePersonDataKeyStore(), logger);
        const encryption = new ColumnEncryption(keys, logger);
        return new KeyProof(
          isSingleTenantProfile(config.deploymentProfile) && config.crypto.provider === 'transit',
          () => proveInstallationKeys(database, keys, encryption),
          logger,
        );
      },
    },
  ],
  exports: [KEY_STORE, KEY_PORT, PersonDataKeys, ColumnEncryption, KeyProof],
})
export class CryptoModule {}
