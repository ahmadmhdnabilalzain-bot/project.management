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
    const database = await this.repository.checkDatabase();
    const installation = this.repository.installationStatus();
    return {
      status: database === 'up' ? 'ready' : 'not_ready',
      checks: { database, ...(installation === undefined ? {} : { installation }) },
    };
  }
}
