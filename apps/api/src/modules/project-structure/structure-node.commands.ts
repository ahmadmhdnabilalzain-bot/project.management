import {
  createNodeInputSchema,
  type CreateNodeInput,
  renameNodeInputSchema,
  type RenameNodeInput,
  type StructureNode,
  type TreeKind,
} from '@pm/contracts';
import type { PinoLogger } from 'nestjs-pino';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  parseIdempotencyKey,
  type IdempotencyResult,
  type IdempotentRequest,
  type StoredResponse,
} from '../../platform/idempotency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ActorContext } from './project-structure.types.js';
import { parseInput } from './tree-service-errors.js';
import type { TreeService } from './tree.service.js';

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const IF_MATCH_HEADER = 'if-match';

/** The request headers a command reads, lower-cased as Fastify delivers them. */
export type RequestHeaders = Readonly<Record<string, string | readonly string[] | undefined>>;

/** What a controller sends back: the status, the headers to set, and the JSON body. */
export interface CommandResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: StructureNode;
}

/** Route templates (conventions section 1.2): the project is always in the path. */
const NODE_COLLECTION: Readonly<Record<TreeKind, string>> = {
  wbs: '/v1/projects/{projectId}/wbs-nodes',
  location: '/v1/projects/{projectId}/location-nodes',
};

/** The part of the idempotency service the commands use, so tests can fake it. */
export interface IdempotentRunner {
  execute(
    request: IdempotentRequest,
    work: (tx: TenantTransaction) => Promise<StoredResponse>,
  ): Promise<IdempotencyResult>;
}

/**
 * The HTTP-facing commands of one tree, and the first consumer of the platform
 * idempotency and concurrency helpers (docs/api/conventions.md sections 4 and 5).
 * A controller authenticates and authorises first (the global `PolicyGuard`),
 * then calls one of these with the raw headers and body; it does no more than
 * copy `status`, `headers` and `body` onto the reply.
 *
 * - `create` is a `POST`: `Idempotency-Key` required, node and key in one transaction.
 * - `rename` is a `PATCH`: `If-Match` required, `STALE_VERSION` on a stale one. Conventions
 *   section 4.2 keeps idempotency keys off `PATCH` (`If-Match` already stops a double apply).
 *
 * Order (conventions section 6.5): headers and body shape (400), then the idempotency claim
 * and replay, then the precondition (428, 409), then references and rules.
 */
export class StructureNodeCommands {
  constructor(
    private readonly kind: TreeKind,
    private readonly tree: TreeService,
    private readonly idempotency: IdempotentRunner,
    private readonly logger: Pick<PinoLogger, 'info'>,
  ) {}

  async create(request: {
    readonly ctx: ActorContext;
    readonly projectId: string;
    readonly headers: RequestHeaders;
    readonly body: unknown;
  }): Promise<CommandResponse> {
    const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) {
      throw new Error('A required idempotency key is never undefined.');
    }
    const input: CreateNodeInput = parseInput(createNodeInputSchema, request.body);
    const result = await this.idempotency.execute(
      {
        tenantId: request.ctx.tenantId,
        userId: request.ctx.actorUserId,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: NODE_COLLECTION[this.kind],
          pathParams: { projectId: request.projectId },
          body: request.body,
        }),
      },
      async (tx) => {
        const node = await this.tree.createNodeIn(tx, request.ctx, request.projectId, input);
        return {
          status: HTTP_CREATED,
          headers: {
            location: `/api${NODE_COLLECTION[this.kind].replace('{projectId}', node.projectId)}/${node.id}`,
            etag: formatRowVersionEtag(node.rowVersion),
            'content-type': 'application/json',
          },
          body: node,
        };
      },
    );
    if (!result.replayed) {
      this.logger.info(
        { kind: this.kind, projectId: request.projectId, actorUserId: request.ctx.actorUserId },
        'Structure node created',
      );
    }
    return {
      status: result.response.status,
      headers: result.replayed
        ? { ...result.response.headers, 'idempotent-replayed': 'true' }
        : result.response.headers,
      body: result.response.body as StructureNode,
    };
  }

  async rename(request: {
    readonly ctx: ActorContext;
    readonly projectId: string;
    readonly nodeId: string;
    readonly headers: RequestHeaders;
    readonly body: unknown;
  }): Promise<CommandResponse> {
    const input: RenameNodeInput = parseInput(renameNodeInputSchema, request.body);
    const expectedRowVersion = parseIfMatch(request.headers[IF_MATCH_HEADER]);
    // `renameNode` runs in its own tenant transaction and logs the rename once it commits.
    const updated = await this.tree.renameNode(request.ctx, request.nodeId, input, {
      projectId: request.projectId,
      expectedRowVersion,
    });
    return {
      status: HTTP_OK,
      headers: {
        etag: formatRowVersionEtag(updated.rowVersion),
        'content-type': 'application/json',
      },
      body: updated,
    };
  }
}
