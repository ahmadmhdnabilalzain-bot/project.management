import { randomUUID } from 'node:crypto';
import { type Resource, resourceFromAttributes } from '@opentelemetry/resources';
import type { AppConfig } from '../../config/index.js';

/** What telemetry needs to know about the process it runs in. */
export interface TelemetryHost {
  readonly serviceName: 'api' | 'relay' | 'worker';
  readonly version: string;
  readonly deploymentProfile: AppConfig['deploymentProfile'];
}

/**
 * Resource attributes (ADR-0018 O3). The service name comes from the process role, never from
 * `OTEL_SERVICE_NAME`, so it cannot drift from the `service` log field.
 */
export function buildResource(config: TelemetryHost, instanceId: string = randomUUID()): Resource {
  return resourceFromAttributes({
    'service.name': config.serviceName,
    'service.version': config.version,
    'service.instance.id': instanceId,
    'deployment.environment.name': config.deploymentProfile,
  });
}
