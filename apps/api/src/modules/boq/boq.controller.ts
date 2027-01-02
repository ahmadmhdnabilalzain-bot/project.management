import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  type BoqBillDetail,
  type BoqBillList,
  type BoqImportResult,
  type BoqItem,
  boqItemInputSchema,
  type BoqItemInput,
  type BoqItemList,
  type BoqItemPrice,
  type BoqPriceImportResult,
  boqPriceInputSchema,
  type BoqPriceInput,
  type BoqPriceList,
  createBoqBillRoute,
  createBoqBillSchema,
  type CreateBoqBill,
  createBoqItemRoute,
  createBoqRevisionRoute,
  deleteBoqItemRoute,
  getBoqBillRoute,
  importBoqFileSchema,
  type ImportBoqFile,
  importBoqItemsRoute,
  importBoqPricesRoute,
  listBoqBillsRoute,
  listBoqItemsQuerySchema,
  listBoqItemsRoute,
  listBoqPricesRoute,
  putBoqItemPriceRoute,
  submitBoqBillRoute,
  updateBoqItemRoute,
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
import { BoqCommands, type BoqCommand, type BoqCommandResult } from './boq.commands.js';
import { BoqImportService } from './boq-import.service.js';
import { BoqPriceService } from './boq-price.service.js';
import type { BoqCaller } from './boq.access.js';
import { boqNotFound } from './boq.errors.js';
import { readQuantities, readRates } from './boq.import.js';
import { BoqService } from './boq.service.js';
import { BoqRevisionService } from './review/boq-revision.service.js';
import { BoqSubmitService } from './review/boq-submit.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** Prices are never cached on the way to the caller. */
const NO_STORE = 'no-store';

type Work<T> = (tx: TenantTransaction, caller: BoqCaller) => Promise<T>;

/** Each permission depends on whose bill it is, so the services decide. */
@Controller()
export class BoqController {
  constructor(
    @Inject(BoqService) private readonly bills: BoqService,
    @Inject(BoqImportService) private readonly imports: BoqImportService,
    @Inject(BoqPriceService) private readonly prices: BoqPriceService,
    @Inject(BoqCommands) private readonly commands: BoqCommands,
    @Inject(Database) private readonly database: Database,
    @Inject(BoqSubmitService) private readonly submissions: BoqSubmitService,
    @Inject(BoqRevisionService) private readonly revisions: BoqRevisionService,
  ) {}

  @Route(listBoqBillsRoute)
  @AuthorisedInService()
  list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<BoqBillList> {
    return this.run(request, projectId, (tx, caller) => this.bills.list(tx, caller));
  }

  @Route(createBoqBillRoute)
  @AuthorisedInService()
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createBoqBillSchema)) body: CreateBoqBill,
  ): Promise<unknown> {
    const command = commandOf(request, projectId);
    return send(reply, await this.commands.createBill(command, body));
  }

  @Route(getBoqBillRoute)
  @AuthorisedInService()
  get(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('billId', idPipe) billId: string,
  ): Promise<BoqBillDetail> {
    return this.run(request, projectId, (tx, caller) => this.bills.get(tx, caller, billId));
  }

  @Route(submitBoqBillRoute)
  @AuthorisedInService()
  async submit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('billId', idPipe) billId: string,
  ): Promise<unknown> {
    const command = commandOf(request, projectId);
    const sent = await this.commands.onBill(command, billId, 'submit', (tx) =>
      this.submissions.submit(tx, command.caller, billId),
    );
    return send(reply, sent);
  }

  @Route(createBoqRevisionRoute)
  @AuthorisedInService()
  async revise(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('billId', idPipe) billId: string,
  ): Promise<unknown> {
    const command = commandOf(request, projectId);
    const opened = await this.commands.onBill(command, billId, 'revise', (tx) =>
      this.revisions.open(tx, command.caller, billId),
    );
    return send(reply, opened);
  }

  @Route(listBoqItemsRoute)
  @AuthorisedInService()
  items(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('billId', idPipe) billId: string,
    @Query(new ZodValidationPipe(listBoqItemsQuerySchema)) query: { after: number },
  ): Promise<BoqItemList> {
    return this.run(request, projectId, (tx, caller) =>
      this.bills.items(tx, caller, billId, query.after),
    );
  }

  @Route(createBoqItemRoute)
  @AuthorisedInService()
  async addItem(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('billId', idPipe) billId: string,
    @Body(new ZodValidationPipe(boqItemInputSchema)) body: BoqItemInput,
  ): Promise<unknown> {
    const command = commandOf(request, projectId);
    return send(reply, await this.commands.addItem(command, billId, body));
  }

  @Route(updateBoqItemRoute)
  @AuthorisedInService()
  async updateItem(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('billId', idPipe) billId: string,
    @Param('itemId', idPipe) itemId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(boqItemInputSchema)) body: BoqItemInput,
  ): Promise<BoqItem> {
    const version = parseIfMatch(ifMatch);
    const item = await this.run(request, projectId, (tx, caller) =>
      this.bills.updateItem(tx, caller, billId, itemId, body, version),
    );
    reply.header('etag', formatRowVersionEtag(item.rowVersion));
    return item;
  }

  @Route(deleteBoqItemRoute)
  @AuthorisedInService()
  async removeItem(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('billId', idPipe) billId: string,
    @Param('itemId', idPipe) itemId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<void> {
    const version = parseIfMatch(ifMatch);
    await this.run(request, projectId, (tx, caller) =>
      this.bills.removeItem(tx, caller, billId, itemId, version),
    );
  }

  @Route(importBoqItemsRoute)
  @AuthorisedInService()
  importItems(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('billId', idPipe) billId: string,
    @Body(new ZodValidationPipe(importBoqFileSchema)) body: ImportBoqFile,
  ): Promise<BoqImportResult> {
    // Permission first; the file is read before any row is locked.
    return this.run(request, projectId, async (tx, caller) => {
      await this.bills.read(tx, caller, billId, 'boq:edit');
      return this.imports.load(tx, caller, billId, readQuantities(body.contentBase64));
    });
  }

  @Route(listBoqPricesRoute)
  @AuthorisedInService()
  async listPrices(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('billId', idPipe) billId: string,
  ): Promise<BoqPriceList> {
    reply.header('cache-control', NO_STORE);
    return this.run(request, projectId, (tx, caller) => this.prices.list(tx, caller, billId));
  }

  @Route(putBoqItemPriceRoute)
  @AuthorisedInService()
  async putPrice(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('billId', idPipe) billId: string,
    @Param('itemId', idPipe) itemId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(boqPriceInputSchema)) body: BoqPriceInput,
  ): Promise<BoqItemPrice> {
    // An item with no price yet has no version to match.
    const version = ifMatch === undefined ? undefined : parseIfMatch(ifMatch);
    const price = await this.run(request, projectId, (tx, caller) =>
      this.prices.put(tx, caller, billId, itemId, body, version),
    );
    reply.headers({ 'cache-control': NO_STORE, etag: formatRowVersionEtag(price.rowVersion) });
    return price;
  }

  @Route(importBoqPricesRoute)
  @AuthorisedInService()
  importPrices(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('billId', idPipe) billId: string,
    @Body(new ZodValidationPipe(importBoqFileSchema)) body: ImportBoqFile,
  ): Promise<BoqPriceImportResult> {
    return this.run(request, projectId, async (tx, caller) => {
      await this.bills.read(tx, caller, billId, 'boq:edit_price');
      return this.prices.load(tx, caller, billId, readRates(body.contentBase64));
    });
  }

  private run<T>(request: FastifyRequest, projectId: string, work: Work<T>): Promise<T> {
    const { caller, scope } = commandOf(request, projectId);
    return this.database.withScope(scope, (tx) => work(tx, caller));
  }
}

/** `404` unless the caller is a participant of the project the path names. */
function commandOf(request: FastifyRequest, projectId: string): BoqCommand {
  const principal = getRequestPrincipal(request);
  const scope: RequestScope | undefined = getRequestScope(request);
  if (principal === undefined || scope?.participantId === undefined) throw boqNotFound();
  if (scope.projectId !== projectId) throw boqNotFound();
  const caller = { principal, projectId, participantId: scope.participantId };
  return { caller, scope, headers: request.headers };
}

function send(reply: FastifyReply, { response, replayed }: BoqCommandResult): unknown {
  reply.status(response.status).headers(response.headers);
  if (replayed) reply.header('idempotent-replayed', 'true');
  return response.body;
}
