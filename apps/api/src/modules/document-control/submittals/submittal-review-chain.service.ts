import {
  publishSubmittalReviewChainRoute,
  type PublishSubmittalReviewChain,
  type SubmittalReviewChainVersion,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
} from '../../../platform/idempotency/index.js';
import type { ProjectTemplates } from '../../platform/workflow/index.js';
import { projectChain, SUBMITTAL_TEMPLATE_KEY } from './domain/review-chain.js';

export interface PublishChainRequest {
  readonly principal: Principal;
  readonly scope: RequestScope;
  readonly projectId: string;
  readonly keyHeader: string | undefined;
  readonly body: PublishSubmittalReviewChain;
}

export interface ReviewChainDependencies {
  readonly templates: Pick<ProjectTemplates, 'publishProjectTemplate' | 'assertMayPublish'>;
  readonly idempotency: Pick<IdempotencyService, 'execute'>;
}

/**
 * A project's own review chain for submittals. The module builds the definition; the engine decides
 * who may publish, validates it and keeps the version. Rounds in flight stay on theirs.
 */
export class SubmittalReviewChainService {
  constructor(private readonly dependencies: ReviewChainDependencies) {}

  async publish(request: PublishChainRequest): Promise<SubmittalReviewChainVersion> {
    const { principal, scope, projectId, body } = request;
    const key = parseIdempotencyKey(request.keyHeader, 'required');
    if (key === undefined) throw new Error(`A required ${IDEMPOTENCY_KEY_HEADER} is never absent.`);
    const { templates, idempotency } = this.dependencies;
    const { response } = await idempotency.execute(
      {
        tenantId: principal.tenantId,
        userId: principal.userId,
        scope,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: publishSubmittalReviewChainRoute.path,
          pathParams: { projectId },
          body,
        }),
      },
      async (tx) => {
        const { templateKey, version } = await templates.publishProjectTemplate(tx, {
          principal,
          templateKey: SUBMITTAL_TEMPLATE_KEY,
          definition: projectChain(body.steps),
        });
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: { templateKey, version },
        };
      },
      async (tx) => {
        await templates.assertMayPublish(tx, principal);
      },
    );
    return response.body as SubmittalReviewChainVersion;
  }
}
