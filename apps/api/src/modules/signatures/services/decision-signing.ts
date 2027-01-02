import type { DecisionSignature } from '@pm/contracts';
import type { PrincipalRequest } from '../../../platform/authz/request-principal.js';
import type { AcrLevel } from '../../../platform/authz/step-up.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { FRESHNESS_SECONDS } from '../domain/commit-checks.js';
import type { Authentication, DecisionToSign, StepUpPort } from '../ports.js';
import type { SignatureKeys } from '../signature-keys.js';
import type { SigningScope } from './challenge.service.js';
import type { CommitRequest, CommitService, CommittedSignature } from './commit.service.js';

/** The level a signature needs when its template step names none (RULINGS §25). */
export const DEFAULT_SIGNING_ACR: AcrLevel = 'pm-mfa';

/** What ties the challenge to the act: the step, or outside one (a submitted form) the record. */
type SignedAct =
  | { readonly stepId: string; readonly record?: never }
  | { readonly stepId: null; readonly record: NonNullable<CommitRequest['record']> };

export type DecisionToCommit = DecisionToSign &
  SignedAct & {
    readonly permission: CommitRequest['permission'];
    readonly minimumAcr: AcrLevel;
    readonly signature: DecisionSignature;
    /** The client's address as the server saw it. */
    readonly address: string;
  };

export interface DecisionSigningDependencies {
  readonly commits: Pick<CommitService, 'commit' | 'recordAudit'>;
  readonly stepUp: StepUpPort;
  readonly sealKeys: Pick<SignatureKeys, 'ensureActive'>;
}

/** What the decision route does to sign the decision it records, in the order it does it. */
export class DecisionSigning {
  constructor(private readonly dependencies: DecisionSigningDependencies) {}

  /** Before the transaction: a tenant that never signed gets its seal key. */
  async prepare(tenantId: string): Promise<void> {
    await this.dependencies.sealKeys.ensureActive(tenantId);
  }

  /** The sign-in behind this request, or `401 STEP_UP_REQUIRED`. */
  authenticate(request: PrincipalRequest, minimumAcr: AcrLevel): Promise<Authentication> {
    return this.dependencies.stepUp.require(request, {
      minAcr: minimumAcr,
      maxAgeSeconds: FRESHNESS_SECONDS,
    });
  }

  /** Call with the engine's locks of the step held. */
  commit(
    tx: TenantTransaction,
    scope: SigningScope,
    decision: DecisionToCommit,
    authentication: Authentication,
  ): Promise<CommittedSignature> {
    const { signature } = decision;
    const { client } = signature;
    return this.dependencies.commits.commit(
      tx,
      scope,
      {
        challengeId: signature.challengeId,
        localeShown: signature.localeShown,
        mark: signature.mark,
        minimumAcr: decision.minimumAcr,
        stepId: decision.stepId,
        ...(decision.record === undefined ? {} : { record: decision.record }),
        outcome: decision.outcome,
        commentSha256: decision.commentSha256,
        resubmissionDueOn: decision.resubmissionDueOn,
        permission: decision.permission,
        client: {
          // Only the browser session has a sign-in that can be raised (ADR-0011 D8).
          channel: 'web_bff',
          appVersion: client.appVersion,
          platformClass: client.platformClass,
          browserFamily: client.browserFamily,
          osFamily: client.osFamily,
          address: decision.address,
          installId: client.installId,
          deviceTime: new Date(client.deviceTime),
          geo: null,
        },
      },
      authentication,
    );
  }

  /** Last in the transaction, after the decision. */
  recordAudit(tx: TenantTransaction, userId: string, signature: CommittedSignature): Promise<void> {
    return this.dependencies.commits.recordAudit(tx, userId, signature);
  }
}
