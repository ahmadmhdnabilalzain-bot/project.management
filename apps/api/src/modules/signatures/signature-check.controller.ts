import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  getSignatureEvidenceRoute,
  revokeSignatureRoute,
  type RevokeSignatureRequest,
  revokeSignatureRequestSchema,
  type SignatureRevocation,
  type SignatureEvidenceBundle,
  type SignatureFileCheck,
  signatureFileCheckRequestSchema,
  type SignatureFileCheckRequest,
  type SignatureVerification,
  verifySignatureRoute,
  verifySignedFileRoute,
} from '@pm/contracts';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  RequirePermission,
  TakesACopy,
} from '../../platform/authz/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { type CheckCaller, SignatureChecks } from './services/signature-checks.js';
import { SignatureRevocations } from './services/signature-revocations.js';
import { revokeResource, verifyResource } from './signature-check.resource.js';
import { SigningRateLimitedError } from './signature.errors.js';

const idPipe = new ZodValidationPipe(z.uuid());

function callerOf(request: PrincipalRequest, projectId: string): CheckCaller {
  const principal = getRequestPrincipal(request);
  const { scope } = request;
  if (principal === undefined || scope === undefined) {
    throw new Error('The policy guard admits no caller without a seat to this route.');
  }
  return { principal, scope, projectId };
}

/** Says how long to wait when the limit on checks is reached. */
async function limited<T>(reply: FastifyReply, work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof SigningRateLimitedError) {
      void reply.header('retry-after', String(error.retryAfterSeconds));
    }
    throw error;
  }
}

@Controller()
export class SignatureCheckController {
  constructor(
    @Inject(SignatureChecks) private readonly checks: SignatureChecks,
    @Inject(SignatureRevocations) private readonly revocations: SignatureRevocations,
  ) {}

  @Route(revokeSignatureRoute)
  @RequirePermission('signature:revoke', revokeResource)
  revoke(
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('signatureId', idPipe) signatureId: string,
    @Body(new ZodValidationPipe(revokeSignatureRequestSchema)) body: RevokeSignatureRequest,
  ): Promise<SignatureRevocation> {
    void reply.status(200);
    const caller = callerOf(request, projectId);
    return this.revocations.revoke(caller, signatureId, body.reasonCode, request);
  }

  @Route(verifySignatureRoute)
  @RequirePermission('signature:verify', verifyResource)
  verify(
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('signatureId', idPipe) signatureId: string,
  ): Promise<SignatureVerification> {
    void reply.status(200);
    return limited(reply, this.checks.verify(callerOf(request, projectId), signatureId));
  }

  @Route(verifySignedFileRoute)
  @RequirePermission('signature:verify', verifyResource)
  verifyFile(
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(signatureFileCheckRequestSchema)) body: SignatureFileCheckRequest,
  ): Promise<SignatureFileCheck> {
    void reply.status(200);
    return limited(reply, this.checks.findByFile(callerOf(request, projectId), body.sha256));
  }

  @Route(getSignatureEvidenceRoute)
  @RequirePermission('signature:verify', verifyResource)
  @TakesACopy()
  evidence(
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('signatureId', idPipe) signatureId: string,
  ): Promise<SignatureEvidenceBundle> {
    return limited(reply, this.checks.evidenceBundle(callerOf(request, projectId), signatureId));
  }
}
