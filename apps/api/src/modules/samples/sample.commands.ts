/** The two commands that must happen once: each commits with its idempotency key. */
import {
  addSampleLogEntryRoute,
  createMaterialSampleRoute,
  type CreateMaterialSampleRequest,
  type MaterialSample,
  type SampleLogEntryRequest,
} from '@pm/contracts';
import { formatRowVersionEtag } from '../../platform/concurrency/index.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  parseIdempotencyKey,
  type IdempotencyService,
} from '../../platform/idempotency/index.js';
import type { SampleRequest, SampleService } from './sample.service.js';

export interface SampleAnswer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: MaterialSample;
}

const headersOf = (sample: MaterialSample) => ({
  etag: formatRowVersionEtag(sample.rowVersion),
  'content-type': 'application/json',
});

function requiredKey(header: string | undefined): string {
  const key = parseIdempotencyKey(header, 'required');
  if (key === undefined) throw new Error(`A required ${IDEMPOTENCY_KEY_HEADER} is never absent.`);
  return key;
}

const replayable = (
  response: { status: number; headers: Record<string, string>; body: unknown },
  replayed: boolean,
): SampleAnswer => ({
  status: response.status,
  headers: replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
  body: response.body as MaterialSample,
});

export class SampleCommands {
  constructor(
    private readonly samples: Pick<SampleService, 'createIn' | 'addLogEntryIn' | 'assertMayLog'>,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
  ) {}

  async create(
    request: SampleRequest,
    keyHeader: string | undefined,
    body: CreateMaterialSampleRequest,
  ): Promise<SampleAnswer> {
    const { caller, projectId } = request;
    const { response, replayed } = await this.idempotency.execute(
      {
        tenantId: caller.tenantId,
        userId: caller.userId,
        scope: { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId },
        key: requiredKey(keyHeader),
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: createMaterialSampleRoute.path,
          pathParams: { projectId },
          body,
        }),
      },
      async (tx) => {
        const created = await this.samples.createIn(tx, request, body);
        const location = createMaterialSampleRoute.path.replace('{projectId}', projectId);
        return {
          status: 201,
          headers: {
            ...headersOf(created),
            location: `/api${location}/${created.submittalId}`,
          },
          body: created,
        };
      },
    );
    return replayable(response, replayed);
  }

  async addLogEntry(
    request: SampleRequest,
    submittalId: string,
    keyHeader: string | undefined,
    entry: SampleLogEntryRequest,
  ): Promise<SampleAnswer> {
    const { caller, projectId } = request;
    const { response, replayed } = await this.idempotency.execute(
      {
        tenantId: caller.tenantId,
        userId: caller.userId,
        scope: { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId },
        key: requiredKey(keyHeader),
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: addSampleLogEntryRoute.path,
          pathParams: { projectId, submittalId },
          body: entry,
        }),
      },
      async (tx) => {
        const sample = await this.samples.addLogEntryIn(tx, request, submittalId, entry);
        return { status: 201, headers: headersOf(sample), body: sample };
      },
      // A stored answer is given again only to somebody who may still write the log.
      async (tx) => {
        await this.samples.assertMayLog(tx, request, submittalId);
      },
    );
    return replayable(response, replayed);
  }
}
