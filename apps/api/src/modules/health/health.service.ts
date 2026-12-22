import { Inject, Injectable } from '@nestjs/common';
import type { HealthDetailsResponse, HealthResponse, ReadinessResponse } from '@pm/contracts';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { HealthRepository } from './health.repository.js';

@Injectable()
export class HealthService {
  constructor(
    @Inject(HealthRepository) private readonly repository: HealthRepository,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  details(): HealthDetailsResponse {
    const { serviceName, client, version, commit } = this.config;
    return { service: serviceName, client, version, commit };
  }

  liveness(): HealthResponse {
    return { status: 'ok' };
  }

  async readiness(): Promise<ReadinessResponse> {
    const [database, keyStore] = await Promise.all([
      this.repository.checkDatabase(),
      this.repository.checkKeyStore(),
    ]);
    const installation = this.repository.installationStatus();
    const ready = database === 'up' && keyStore !== 'down';
    return {
      status: ready ? 'ready' : 'not_ready',
      checks: {
        database,
        ...(keyStore === undefined ? {} : { keyStore }),
        ...(installation === undefined ? {} : { installation }),
      },
    };
  }
}
