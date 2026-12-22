import { Inject, Injectable } from '@nestjs/common';
import type { DependencyStatus } from '@pm/contracts';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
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
  async checkDatabase(): Promise<DependencyStatus> {
    const timeoutMs = this.config.readinessTimeoutMs;
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new ReadinessTimeoutError('database', timeoutMs));
      }, timeoutMs);
    });
    try {
      await Promise.race([this.database.ping(), deadline]);
      return 'up';
    } catch (error) {
      this.logger.error({ err: error, dependency: 'database' }, 'Readiness check failed');
      return 'down';
    } finally {
      clearTimeout(timer);
    }
  }
}
