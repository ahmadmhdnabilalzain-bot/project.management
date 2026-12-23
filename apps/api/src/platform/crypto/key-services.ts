/**
 * How the person data keys and their proof are built from the configuration. The crypto module and
 * an operator's command share this, so that neither wraps a new key under a key store the other
 * would refuse.
 */
import type { AppConfig } from '../../config/index.js';
import type { Database } from '../database/database.js';
import { isSingleTenantProfile } from '../installation/index.js';
import { ColumnEncryption } from './column-encryption.js';
import { loadEscrowSealer } from './escrow.js';
import type { KeyPort } from './key-port.js';
import { KeyProof, type KeyProofLogger, proveInstallationKeys } from './key-proof.js';
import { DrizzlePersonDataKeyStore } from './person-data-key-store.js';
import { PersonDataKeys } from './person-data-keys.js';
import { PersonKeyUpkeep } from './person-key-upkeep.js';

type KeyLogger = ConstructorParameters<typeof PersonKeyUpkeep>[2] & KeyProofLogger;
type EncryptionLogger = ConstructorParameters<typeof ColumnEncryption>[1];

export function createPersonDataKeys(
  config: AppConfig,
  keyPort: KeyPort,
  proof: KeyProof,
  logger: ConstructorParameters<typeof PersonDataKeys>[2],
): PersonDataKeys {
  return new PersonDataKeys(keyPort, new DrizzlePersonDataKeyStore(), logger, {
    escrow: loadEscrowSealer(config.crypto.escrowKeyFile),
    beforeNewKey: () => {
      proof.assertProven();
    },
  });
}

export function createKeyProof(
  config: AppConfig,
  database: Database,
  keyPort: KeyPort,
  logger: KeyLogger & EncryptionLogger,
): KeyProof {
  // Its own services: the shared ones ask this proof before they wrap a key.
  const keys = new PersonKeyUpkeep(keyPort, new DrizzlePersonDataKeyStore(), logger);
  const encryption = new ColumnEncryption(keys, logger);
  return new KeyProof(
    isSingleTenantProfile(config.deploymentProfile) && config.crypto.provider === 'transit',
    () => proveInstallationKeys(database, keys, encryption),
    logger,
  );
}
