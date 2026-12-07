import { Inject, Injectable } from '@nestjs/common';
import type { DependencyStatus } from '@pm/contracts';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { Database } from '../../platform/database/database.js';

/** Probes the infrastructure the service depends on. */
@Injectable()
export class HealthRepository {
  constructor(
    @Inject(Database) private readonly database: Database,
    @InjectPinoLogger(HealthRepository.name) private readonly logger: PinoLogger,
  ) {}

  /**
   * A failed probe is the expected "down" signal, not an error to propagate:
   * the readiness endpoint reports it as a 503 and the cause is logged here.
   */
  async checkDatabase(): Promise<DependencyStatus> {
    try {
      await this.database.ping();
      return 'up';
    } catch (error) {
      this.logger.error({ err: error, dependency: 'database' }, 'Readiness check failed');
      return 'down';
    }
  }
}
