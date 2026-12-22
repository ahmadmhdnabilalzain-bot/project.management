import { Inject, Injectable } from '@nestjs/common';
import type { HealthResponse, ReadinessResponse } from '@pm/contracts';
import { HealthRepository } from './health.repository.js';

@Injectable()
export class HealthService {
  constructor(@Inject(HealthRepository) private readonly repository: HealthRepository) {}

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
