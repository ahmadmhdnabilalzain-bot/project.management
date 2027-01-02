import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  type ChatThread,
  type ChatThreadListResponse,
  type ChatThreadMessage,
  type ChatThreadMessageListResponse,
  chatThreadParamsSchema,
  idParamSchema,
  listChatThreadMessagesRoute,
  listChatThreadsRoute,
  type ListMessagesQuery,
  listMessagesQuerySchema,
  markChatThreadReadRoute,
  type MarkReadRequest,
  markReadRequestSchema,
  postChatThreadMessageRoute,
  type PostMessageRequest,
  postMessageRequestSchema,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { RequirePermission } from '../../platform/authz/index.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { IDEMPOTENCY_KEY_HEADER } from '../../platform/idempotency/index.js';
import { asChatAnswer } from './chat.database-errors.js';
import type { ChatViewer } from './chat.model.js';
import { chatResource } from './chat.resource.js';
import { ChatThreadCommands } from './chat.thread.commands.js';
import { ChatThreads, type ThreadRef } from './chat.threads.js';
import { asViewer, limited, viewerOf } from './chat.viewer.js';

const idPipe = new ZodValidationPipe(idParamSchema);
const typePipe = new ZodValidationPipe(chatThreadParamsSchema.shape.recordType);
const scopePipe = new ZodValidationPipe(chatThreadParamsSchema.shape.scope);

/** HTTP transport of the threads on records. */
@Controller()
export class ChatThreadController {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ChatThreads) private readonly threads: ChatThreads,
    @Inject(ChatThreadCommands) private readonly commands: ChatThreadCommands,
  ) {}

  @Route(listChatThreadsRoute)
  @RequirePermission('chat_dm:view', chatResource)
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordType', typePipe) recordType: ThreadRef['recordType'],
    @Param('recordId', idPipe) recordId: string,
  ): Promise<ChatThreadListResponse> {
    return {
      items: await this.scoped(request, projectId, (tx, viewer) =>
        this.threads.summaries(tx, viewer, { recordType, recordId }),
      ),
    };
  }

  @Route(listChatThreadMessagesRoute)
  @RequirePermission('chat_dm:view', chatResource)
  messages(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordType', typePipe) recordType: ThreadRef['recordType'],
    @Param('recordId', idPipe) recordId: string,
    @Param('scope', scopePipe) scope: ThreadRef['scope'],
    @Query(new ZodValidationPipe(listMessagesQuerySchema)) query: ListMessagesQuery,
  ): Promise<ChatThreadMessageListResponse> {
    return this.scoped(request, projectId, (tx, viewer) =>
      this.threads.list(tx, viewer, { recordType, recordId, scope }, query),
    );
  }

  @Route(postChatThreadMessageRoute)
  @RequirePermission('chat_message:create', chatResource)
  async post(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordType', typePipe) recordType: ThreadRef['recordType'],
    @Param('recordId', idPipe) recordId: string,
    @Param('scope', scopePipe) scope: ThreadRef['scope'],
    @Headers(IDEMPOTENCY_KEY_HEADER) key: string | undefined,
    @Body(new ZodValidationPipe(postMessageRequestSchema)) body: PostMessageRequest,
  ): Promise<ChatThreadMessage> {
    const viewer = viewerOf(request, projectId);
    const ref = { recordType, recordId, scope };
    const result = await limited(reply, () =>
      asChatAnswer(() => this.commands.post(viewer, ref, body, key)),
    );
    reply.status(result.status);
    void reply.headers(result.headers);
    // The command has checked the record, on a first post and on a repeated key alike.
    return asViewer(this.database, viewer, (tx) => this.threads.get(tx, ref, result.messageId));
  }

  @Route(markChatThreadReadRoute)
  @RequirePermission('chat_dm:view', chatResource)
  read(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordType', typePipe) recordType: ThreadRef['recordType'],
    @Param('recordId', idPipe) recordId: string,
    @Param('scope', scopePipe) scope: ThreadRef['scope'],
    @Body(new ZodValidationPipe(markReadRequestSchema)) body: MarkReadRequest,
  ): Promise<ChatThread> {
    return this.scoped(request, projectId, (tx, viewer) =>
      this.threads.read(tx, viewer, { recordType, recordId, scope }, body.lastReadSeq),
    );
  }

  private scoped<T>(
    request: FastifyRequest,
    projectId: string,
    work: (tx: TenantTransaction, viewer: ChatViewer) => Promise<T>,
  ): Promise<T> {
    const viewer = viewerOf(request, projectId);
    return asViewer(this.database, viewer, (tx) => work(tx, viewer));
  }
}
