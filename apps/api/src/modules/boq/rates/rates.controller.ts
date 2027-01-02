import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type BoqBuildUp,
  type BoqItemPrice,
  getBoqBuildUpRoute,
  putBoqBuildUpRoute,
  putBoqBuildUpSchema,
  type PutBoqBuildUp,
  applyBoqBuildUpRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuthorisedInService } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import type { BoqCaller } from '../boq.access.js';
import { commandOf, idPipe, NO_STORE } from '../boq.http.js';
import { BoqRateService } from './rates.service.js';

type Work<T> = (tx: TenantTransaction, caller: BoqCaller) => Promise<T>;

/** Rate analysis. The service decides who may do what. */
@Controller()
export class BoqRateController {
  constructor(
    @Inject(BoqRateService) private readonly rates: BoqRateService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(getBoqBuildUpRoute)
  @AuthorisedInService()
  async read(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('billId', idPipe) billId: string,
    @Param('itemId', idPipe) itemId: string,
  ): Promise<BoqBuildUp> {
    const buildUp = await this.run(request, projectId, (tx, caller) =>
      this.rates.read(tx, caller, billId, itemId),
    );
    return tagged(reply, buildUp);
  }

  @Route(putBoqBuildUpRoute)
  @AuthorisedInService()
  async put(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('billId', idPipe) billId: string,
    @Param('itemId', idPipe) itemId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(putBoqBuildUpSchema)) body: PutBoqBuildUp,
  ): Promise<BoqBuildUp> {
    // An item with no build-up yet has no version to match.
    const version = ifMatch === undefined ? undefined : parseIfMatch(ifMatch);
    const buildUp = await this.run(request, projectId, (tx, caller) =>
      this.rates.put(tx, caller, billId, itemId, body, version),
    );
    return tagged(reply, buildUp);
  }

  @Route(applyBoqBuildUpRoute)
  @AuthorisedInService()
  async apply(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('billId', idPipe) billId: string,
    @Param('itemId', idPipe) itemId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<BoqItemPrice> {
    const version = parseIfMatch(ifMatch);
    const price = await this.run(request, projectId, (tx, caller) =>
      this.rates.apply(tx, caller, billId, itemId, version),
    );
    reply.headers({ 'cache-control': NO_STORE, etag: formatRowVersionEtag(price.rowVersion) });
    return price;
  }

  private run<T>(request: FastifyRequest, projectId: string, work: Work<T>): Promise<T> {
    const { caller, scope } = commandOf(request, projectId);
    return this.database.withScope(scope, (tx) => work(tx, caller));
  }
}

function tagged(reply: FastifyReply, buildUp: BoqBuildUp): BoqBuildUp {
  reply.header('cache-control', NO_STORE);
  if (buildUp.rowVersion !== null) reply.header('etag', formatRowVersionEtag(buildUp.rowVersion));
  return buildUp;
}
