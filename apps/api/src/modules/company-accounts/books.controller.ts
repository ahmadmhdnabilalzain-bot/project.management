import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CompanyRoute, RequirePermission } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { nextLink } from '../../platform/http/next-link.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { AccountService } from './account.service.js';
import { booksActorOf, companyBooksResource } from './books-actor.js';
import { createOnce } from './books-command.js';
import {
  type AccountList,
  type AccountResponse,
  accountParamSchema,
  type BooksResponse,
  type CreateAccount,
  createAccountSchema,
  type ListAccountsQuery,
  listAccountsQuerySchema,
  type OpenBooks,
  openBooksSchema,
  organisationParamSchema,
  type PatchAccount,
  patchAccountSchema,
} from './books.contract.js';
import { booksRoutes } from './books.routes.js';
import { BooksService } from './books.service.js';

const organisationPipe = new ZodValidationPipe(organisationParamSchema);

/** HTTP transport for a company's books. Every route is a company route: company roles alone count. */
@Controller()
export class BooksController {
  constructor(
    @Inject(BooksService) private readonly books: BooksService,
    @Inject(AccountService) private readonly accounts: AccountService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(booksRoutes.get)
  @CompanyRoute()
  @RequirePermission('journal:view', companyBooksResource)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<BooksResponse> {
    const found = await this.books.get(booksActorOf(request));
    reply.header('etag', formatRowVersionEtag(found.rowVersion));
    return found;
  }

  @Route(booksRoutes.open)
  @CompanyRoute()
  @RequirePermission('erp:configure', companyBooksResource)
  open(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisationPipe) organisationId: string,
    @Body(new ZodValidationPipe(openBooksSchema)) body: OpenBooks,
  ): Promise<BooksResponse> {
    const actor = booksActorOf(request);
    return createOnce(
      this.idempotency,
      actor,
      request,
      reply,
      { route: booksRoutes.open, pathParams: { organisationId }, body },
      (tx) => this.books.openIn(tx, actor, body),
    );
  }

  @Route(booksRoutes.listAccounts)
  @CompanyRoute()
  @RequirePermission('journal:view', companyBooksResource)
  async listAccounts(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisationPipe) organisationId: string,
    @Query(new ZodValidationPipe(listAccountsQuerySchema)) query: ListAccountsQuery,
  ): Promise<AccountList> {
    const list = await this.accounts.list(booksActorOf(request), query);
    const { limit, nextCursor } = list.page;
    if (nextCursor !== null) {
      const path = booksRoutes.listAccounts.path.replace('{organisationId}', organisationId);
      reply.header('link', nextLink(path, { limit, cursor: nextCursor }));
    }
    return list;
  }

  @Route(booksRoutes.createAccount)
  @CompanyRoute()
  @RequirePermission('erp:configure', companyBooksResource)
  createAccount(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisationPipe) organisationId: string,
    @Body(new ZodValidationPipe(createAccountSchema)) body: CreateAccount,
  ): Promise<AccountResponse> {
    const actor = booksActorOf(request);
    return createOnce(
      this.idempotency,
      actor,
      request,
      reply,
      { route: booksRoutes.createAccount, pathParams: { organisationId }, body },
      (tx) => this.accounts.createIn(tx, actor, body),
    );
  }

  @Route(booksRoutes.patchAccount)
  @CompanyRoute()
  @RequirePermission('erp:configure', companyBooksResource)
  async patchAccount(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('accountId', new ZodValidationPipe(accountParamSchema)) accountId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(patchAccountSchema)) body: PatchAccount,
  ): Promise<AccountResponse> {
    const updated = await this.accounts.update(
      booksActorOf(request),
      accountId,
      parseIfMatch(ifMatch),
      body,
    );
    reply.header('etag', formatRowVersionEtag(updated.rowVersion));
    return updated;
  }
}
