import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pino } from 'pino';
import { logFailure } from '../../audit/cli/log-failure.js';
import { splitEscrowKey } from '../escrow-shares.js';
import { EscrowSealer, generateEscrowKeys } from '../escrow.js';

/**
 * `node dist/platform/crypto/cli/escrow-ceremony.js <empty-directory>`: the key ceremony
 * (ADR-0019 D5.2). Run it on a machine or a container **without a network**. Writes `escrow.key`
 * (the public key and the tag key), which goes to the installation as a secret file, and five
 * shares, one for each custodian. The private key is never written anywhere.
 */
const logger = pino({ messageKey: 'message', base: { service: 'keys-escrow-ceremony' } });

async function main(directory: string | undefined): Promise<void> {
  if (directory === undefined) {
    throw new Error('Usage: escrow-ceremony <empty-directory>');
  }
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const { sealerFile, secret } = generateEscrowKeys();
  let shares: string[];
  try {
    shares = await splitEscrowKey(secret);
  } finally {
    secret.fill(0);
  }
  // `wx`: a second ceremony never overwrites the shares of an earlier one.
  writeFileSync(path.join(directory, 'escrow.key'), sealerFile, { flag: 'wx', mode: 0o400 });
  shares.forEach((share, index) => {
    const file = path.join(directory, `escrow-share-${String(index + 1)}.txt`);
    writeFileSync(file, `${share}\n`, { flag: 'wx', mode: 0o400 });
  });
  logger.info(
    { escrowKeyId: EscrowSealer.parse(sealerFile).id, shares: shares.length, directory },
    'Ceremony done. Give each share to its custodian and delete it here',
  );
}

main(process.argv[2]).catch((error: unknown) => {
  logFailure(logger, error, 'The key ceremony could not finish');
  process.exitCode = 2;
});
