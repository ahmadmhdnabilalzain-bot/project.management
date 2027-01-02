import { Body, Controller, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import {
  closeContractNoticeRoute,
  closeNoticeSchema,
  type CloseNotice,
  createContractNoticeRoute,
  createNoticeSchema,
  type CreateNotice,
  getContractNoticeRoute,
  listContractNoticesRoute,
  type NoticeDetail,
  type NoticeList,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AuthorisedInService } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { TermsCommands } from './commercial-terms.commands.js';
import { created, scoped } from './commercial-terms.http.js';
import { NoticesService } from './notices.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** Each answer also depends on the contract, so the service decides. */
@Controller()
export class NoticesController {
  constructor(
    @Inject(NoticesService) private readonly notices: NoticesService,
    @Inject(TermsCommands) private readonly commands: TermsCommands,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listContractNoticesRoute)
  @AuthorisedInService()
  list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<NoticeList> {
    const exchange = { database: this.database, request, reply, projectId };
    return scoped(exchange, (tx, caller) => this.notices.list(tx, caller));
  }

  @Route(createContractNoticeRoute)
  @AuthorisedInService()
  create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createNoticeSchema)) body: CreateNotice,
  ): Promise<unknown> {
    return created(
      this.commands,
      { request, reply, projectId },
      {
        permission: 'contract_notice:create',
        routeTemplate: createContractNoticeRoute.path,
        pathParams: { projectId },
        body,
        create: (tx, caller) => this.notices.create(tx, caller, body),
      },
    );
  }

  @Route(getContractNoticeRoute)
  @AuthorisedInService()
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('noticeId', idPipe) id: string,
  ): Promise<NoticeDetail> {
    const exchange = { database: this.database, request, reply, projectId };
    const notice = await scoped(exchange, (tx, caller) => this.notices.get(tx, caller, id));
    reply.header('etag', formatRowVersionEtag(notice.rowVersion));
    return notice;
  }

  @Route(closeContractNoticeRoute)
  @HttpCode(200)
  @AuthorisedInService()
  async close(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('noticeId', idPipe) id: string,
    @Body(new ZodValidationPipe(closeNoticeSchema)) body: CloseNotice,
  ): Promise<NoticeDetail> {
    const version = parseIfMatch(request.headers['if-match']);
    const exchange = { database: this.database, request, reply, projectId };
    const notice = await scoped(exchange, (tx, caller) =>
      this.notices.close(tx, caller, id, body, version),
    );
    reply.header('etag', formatRowVersionEtag(notice.rowVersion));
    return notice;
  }
}
