/** The routes done at most once per key (conventions section 4), each in one transaction. */
import {
  type CreatePlantAsset,
  type CreatePlantCertificate,
  createPlantAssetRoute,
  createPlantCertificateRoute,
  type PlantAssetDetail,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import { formatRowVersionEtag } from '../../platform/concurrency/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { servedPath } from '../../platform/http/api-prefix.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
  type StoredResponse,
} from '../../platform/idempotency/index.js';
import type { PlantAssetService } from './plant-asset.service.js';
import type { PlantCertificateService } from './plant-certificate.service.js';
import type { PlantAccess, PlantCaller } from './plant.access.js';
import { plantForbidden } from './plant.errors.js';

export interface PlantCommand {
  readonly caller: PlantCaller;
  readonly scope: RequestScope;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

export interface PlantCommandResult {
  readonly response: StoredResponse;
  readonly replayed: boolean;
}

export class PlantCommands {
  constructor(
    private readonly assets: Pick<PlantAssetService, 'create'>,
    private readonly certificates: Pick<PlantCertificateService, 'record'>,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
    private readonly access: Pick<PlantAccess, 'may'>,
  ) {}

  register(command: PlantCommand, body: CreatePlantAsset): Promise<PlantCommandResult> {
    this.assertStill(command, 'plant:create');
    const route = { template: createPlantAssetRoute.path, params: {}, body };
    return this.run(command, route, (tx) => this.assets.create(tx, command.caller, body));
  }

  recordCertificate(
    command: PlantCommand,
    assetId: string,
    body: CreatePlantCertificate,
  ): Promise<PlantCommandResult> {
    this.assertStill(command, 'plant_certificate:create');
    const route = { template: createPlantCertificateRoute.path, params: { assetId }, body };
    return this.run(command, route, (tx) =>
      this.certificates.record(tx, command.caller, assetId, body),
    );
  }

  /** Before the key is looked up, so a replay is refused to whoever lost the permission. */
  private assertStill({ caller }: PlantCommand, permission: Permission): void {
    if (!this.access.may(caller, permission)) throw plantForbidden();
  }

  private run(
    { caller, scope, headers }: PlantCommand,
    route: { template: string; params: Record<string, string>; body: unknown },
    work: (tx: TenantTransaction) => Promise<PlantAssetDetail>,
  ): Promise<PlantCommandResult> {
    const key = parseIdempotencyKey(headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const request = {
      tenantId: caller.principal.tenantId,
      userId: caller.principal.userId,
      projectId: caller.projectId,
      scope,
      key,
      fingerprint: fingerprintRequest({
        method: 'POST',
        routeTemplate: route.template,
        pathParams: { projectId: caller.projectId, ...route.params },
        body: route.body,
      }),
    };
    return this.idempotency.execute(request, async (tx) => {
      const asset = await work(tx);
      const location = servedPath(`/v1/projects/${caller.projectId}/plant-assets/${asset.id}`);
      return {
        status: 201,
        headers: {
          'content-type': 'application/json',
          etag: formatRowVersionEtag(asset.rowVersion),
          location,
        },
        body: asset,
      };
    });
  }
}
