import { Body, Controller, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type CertificateDetail,
  type CertificateList,
  createCertificateRoute,
  createCertificateSchema,
  type CreateCertificate,
  getCertificateRoute,
  issueCertificateRoute,
  listCertificatesRoute,
  saveCertificateRoute,
  saveCertificateSchema,
  type SaveCertificate,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AuthorisedInService,
  getRequestPrincipal,
  getRequestScope,
} from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import type { CertificateCaller } from './certificates.decisions.js';
import { CertificateDecisions } from './certificates.decisions.js';
import { certificateForbidden, certificateNotFound } from './certificates.errors.js';
import { CertificateService } from './certificates.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** `404` unless the caller is a participant of the project the path names. */
function callerOf(
  request: FastifyRequest,
  projectId: string,
): { readonly caller: CertificateCaller; readonly scope: RequestScope } {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  if (principal === undefined || scope?.participantId === undefined) throw certificateNotFound();
  if (scope.projectId !== projectId) throw certificateNotFound();
  return { caller: { principal, projectId, participantId: scope.participantId }, scope };
}

/** Each answer also depends on which company raised the certificate, so the service decides. */
@Controller()
export class CertificateController {
  constructor(
    @Inject(CertificateService) private readonly certificates: CertificateService,
    @Inject(CertificateDecisions) private readonly decisions: CertificateDecisions,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listCertificatesRoute)
  @AuthorisedInService()
  list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<CertificateList> {
    return this.scoped(request, reply, projectId, (tx, caller) =>
      this.certificates.list(tx, caller),
    );
  }

  @Route(createCertificateRoute)
  @AuthorisedInService()
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createCertificateSchema)) body: CreateCertificate,
  ): Promise<unknown> {
    const { caller, scope } = callerOf(request, projectId);
    // Before the key is looked up, so a replay is refused to whoever lost the permission.
    if (!this.decisions.may(caller, 'ipc:create')) throw certificateForbidden();
    const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const command = {
      tenantId: caller.principal.tenantId,
      userId: caller.principal.userId,
      projectId,
      scope,
      key,
      fingerprint: fingerprintRequest({
        method: 'POST',
        routeTemplate: createCertificateRoute.path,
        pathParams: { projectId },
        body,
      }),
    };
    // The stored answer names the certificate only: no figure is kept with the key.
    const { response, replayed } = await this.idempotency.execute(command, async (tx) => ({
      status: 201,
      headers: { 'content-type': 'application/json' },
      body: { id: (await this.certificates.create(tx, caller, body)).id },
    }));
    const { id } = z.object({ id: z.uuid() }).parse(response.body);
    reply.status(response.status);
    reply.headers(response.headers);
    reply.header('cache-control', 'no-store');
    if (replayed) reply.header('idempotent-replayed', 'true');
    return this.record(request, reply, projectId, (tx, who) => this.certificates.get(tx, who, id));
  }

  @Route(getCertificateRoute)
  @AuthorisedInService()
  get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('certificateId', idPipe) id: string,
  ): Promise<CertificateDetail> {
    return this.record(request, reply, projectId, (tx, caller) =>
      this.certificates.get(tx, caller, id),
    );
  }

  @Route(saveCertificateRoute)
  @AuthorisedInService()
  save(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('certificateId', idPipe) id: string,
    @Body(new ZodValidationPipe(saveCertificateSchema)) body: SaveCertificate,
  ): Promise<CertificateDetail> {
    const version = parseIfMatch(request.headers['if-match']);
    return this.record(request, reply, projectId, (tx, caller) =>
      this.certificates.save(tx, caller, id, body, version),
    );
  }

  @Route(issueCertificateRoute)
  @HttpCode(200)
  @AuthorisedInService()
  issue(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('certificateId', idPipe) id: string,
  ): Promise<CertificateDetail> {
    const version = parseIfMatch(request.headers['if-match']);
    return this.record(request, reply, projectId, (tx, caller) =>
      this.certificates.issue(tx, caller, id, version),
    );
  }

  /** Runs `work` in the caller's scope. Every answer is money, so none is cached. */
  private scoped<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    projectId: string,
    work: (tx: TenantTransaction, caller: CertificateCaller) => Promise<T>,
  ): Promise<T> {
    const { caller, scope } = callerOf(request, projectId);
    reply.header('cache-control', 'no-store');
    return this.database.withScope(scope, (tx) => work(tx, caller));
  }

  /** A certificate, with its version as the `ETag` the next change must send back. */
  private async record(
    request: FastifyRequest,
    reply: FastifyReply,
    projectId: string,
    work: (tx: TenantTransaction, caller: CertificateCaller) => Promise<CertificateDetail>,
  ): Promise<CertificateDetail> {
    const found = await this.scoped(request, reply, projectId, work);
    reply.header('etag', formatRowVersionEtag(found.rowVersion));
    return found;
  }
}
