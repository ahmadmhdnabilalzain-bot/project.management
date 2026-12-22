import type { OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import type { PinoLogger } from 'nestjs-pino';
import { type KeyStore, keyStoreClients } from './key-store.js';
import { renewTokenPeriodically } from './token-renewal.js';

/**
 * Checks each token file at start-up (a missing one stops the process) and keeps the tokens
 * renewed. The store itself may be down or sealed at start-up, for example after a server
 * restart: the process starts, key operations fail closed and readiness says so.
 */
export class KeyStoreLifecycle implements OnModuleInit, OnApplicationShutdown {
  private stops: (() => void)[] = [];

  constructor(
    private readonly keyStore: KeyStore,
    private readonly logger: Pick<PinoLogger, 'error'>,
  ) {}

  async onModuleInit(): Promise<void> {
    for (const { use, client } of keyStoreClients(this.keyStore)) {
      await client.token();
      this.stops.push(
        renewTokenPeriodically(client, (error) => {
          this.logger.error({ err: error, use }, 'Key store token renewal failed');
        }),
      );
    }
  }

  onApplicationShutdown(): void {
    for (const stop of this.stops) stop();
    this.stops = [];
  }
}
