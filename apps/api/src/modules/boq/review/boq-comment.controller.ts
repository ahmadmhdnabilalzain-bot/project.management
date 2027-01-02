import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import {
  answerBoqCommentSchema,
  type AnswerBoqComment,
  type BoqComment,
  type BoqCommentList,
  createBoqCommentRoute,
  decideBoqAnswerSchema,
  type DecideBoqAnswer,
  listBoqCommentsRoute,
  putBoqCommentAnswerRoute,
  putBoqCommentDecisionRoute,
  raiseBoqCommentSchema,
  type RaiseBoqComment,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuthorisedInService } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import type { BoqCaller } from '../boq.access.js';
import { BoqCommands } from '../boq.commands.js';
import { commandOf, idPipe, NO_STORE, send } from '../boq.http.js';
import { BoqCommentService } from './boq-comment.service.js';

type Work<T> = (tx: TenantTransaction, caller: BoqCaller) => Promise<T>;

/** The comments of a bill's review. The service decides who may do what. */
@Controller()
export class BoqCommentController {
  constructor(
    @Inject(BoqCommentService) private readonly comments: BoqCommentService,
    @Inject(BoqCommands) private readonly commands: BoqCommands,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listBoqCommentsRoute)
  @AuthorisedInService()
  async listComments(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('billId', idPipe) billId: string,
  ): Promise<BoqCommentList> {
    // A comment on a price is among them for whoever may read one.
    reply.header('cache-control', NO_STORE);
    return this.run(request, projectId, (tx, caller) => this.comments.list(tx, caller, billId));
  }

  @Route(createBoqCommentRoute)
  @AuthorisedInService()
  async raiseComment(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('billId', idPipe) billId: string,
    @Body(new ZodValidationPipe(raiseBoqCommentSchema)) body: RaiseBoqComment,
  ): Promise<unknown> {
    const command = commandOf(request, projectId);
    const raised = await this.commands.raiseComment(command, billId, body, (tx) =>
      this.comments.raise(tx, command.caller, billId, body),
    );
    reply.header('cache-control', NO_STORE);
    return send(reply, raised);
  }

  @Route(putBoqCommentAnswerRoute)
  @AuthorisedInService()
  async answerComment(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('billId', idPipe) billId: string,
    @Param('commentId', idPipe) commentId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(answerBoqCommentSchema)) body: AnswerBoqComment,
  ): Promise<BoqComment> {
    const version = parseIfMatch(ifMatch);
    const comment = await this.run(request, projectId, (tx, caller) =>
      this.comments.answer(tx, caller, billId, commentId, body.answer, version),
    );
    reply.headers({ 'cache-control': NO_STORE, etag: formatRowVersionEtag(comment.rowVersion) });
    return comment;
  }

  @Route(putBoqCommentDecisionRoute)
  @AuthorisedInService()
  async decideComment(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('billId', idPipe) billId: string,
    @Param('commentId', idPipe) commentId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(decideBoqAnswerSchema)) body: DecideBoqAnswer,
  ): Promise<BoqComment> {
    const version = parseIfMatch(ifMatch);
    const comment = await this.run(request, projectId, (tx, caller) =>
      this.comments.decide(tx, caller, billId, commentId, body.accepted, version),
    );
    reply.headers({ 'cache-control': NO_STORE, etag: formatRowVersionEtag(comment.rowVersion) });
    return comment;
  }

  private run<T>(request: FastifyRequest, projectId: string, work: Work<T>): Promise<T> {
    const { caller, scope } = commandOf(request, projectId);
    return this.database.withScope(scope, (tx) => work(tx, caller));
  }
}
