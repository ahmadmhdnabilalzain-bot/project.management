import { randomUUID } from 'node:crypto';
import { type Resource, resourceFromAttributes } from '@opentelemetry/resources';
import type { AppConfig } from '../../config/index.js';

/** What telemetry needs to know about the process it runs in. */
export interface TelemetryHost {
  readonly serviceName: 'api' | 'relay' | 'worker';
  readonly version: string;
  readonly client: string;
  readonly commit: string;
  readonly deploymentProfile: AppConfig['deploymentProfile'];
}

/**
 * Resource attributes (ADR-0018 O3). The service name comes from the process role, never from
 * `OTEL_SERVICE_NAME`, so it cannot drift from the `service` log field. Client, version and commit
 * are the values the log lines carry, so a metric or a trace leads to one repository and release.
 */
export function buildResource(config: TelemetryHost, instanceId: string = randomUUID()): Resource {
  return resourceFromAttributes({
    'service.name': config.serviceName,
    'service.version': config.version,
    'vcs.ref.head.revision': config.commit,
    'pm.client': config.client,
    'service.instance.id': instanceId,
    'deployment.environment.name': config.deploymentProfile,
  });
}
