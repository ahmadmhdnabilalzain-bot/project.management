import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  type ChatConversation,
  type ChatConversationListResponse,
  type ChatMessage,
  type ChatMessageListResponse,
  type ChatRecipientsResponse,
  deleteChatMessageRoute,
  editChatMessageRoute,
  type EditMessageRequest,
  editMessageRequestSchema,
  idParamSchema,
  listChatConversationsRoute,
  listChatMessagesRoute,
  listChatRecipientsRoute,
  type ListConversationsQuery,
  listConversationsQuerySchema,
  listMessagesQuerySchema,
  type ListMessagesQuery,
  markChatReadRoute,
  type MarkReadRequest,
  markReadRequestSchema,
  openDirectMessageRoute,
  type OpenDirectMessageRequest,
  openDirectMessageRequestSchema,
  postChatMessageRoute,
  type PostMessageRequest,
  postMessageRequestSchema,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
} from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/row-version.js';
import { Database } from '../../platform/database/database.js';
import { isUniqueViolation } from '../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { instantList, listScope } from '../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { IDEMPOTENCY_KEY_HEADER } from '../../platform/idempotency/index.js';
import { ChatCommands } from './chat.commands.js';
import { ChatConversations } from './chat.conversations.js';
import { asChatAnswer } from './chat.database-errors.js';
import { chatForbidden, ChatRateLimitedError } from './chat.errors.js';
import { ChatMessages } from './chat.messages.js';
import type { ChatViewer } from './chat.model.js';
import { chatResource } from './chat.resource.js';

const idPipe = new ZodValidationPipe(idParamSchema);
const CONVERSATIONS = instantList('chat-conversations', 'activity desc,id asc');

/** HTTP transport of chat: identify the caller, open the scope, call the service. */
@Controller()
export class ChatController {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ChatConversations) private readonly conversations: ChatConversations,
    @Inject(ChatMessages) private readonly messages: ChatMessages,
    @Inject(ChatCommands) private readonly commands: ChatCommands,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
  ) {}

  @Route(listChatRecipientsRoute)
  @RequirePermission('chat_dm:create', chatResource)
  async recipients(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<ChatRecipientsResponse> {
    return {
      items: await this.scoped(request, projectId, (tx, viewer) =>
        this.conversations.recipients(tx, viewer),
      ),
    };
  }

  @Route(listChatConversationsRoute)
  @RequirePermission('chat_dm:view', chatResource)
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listConversationsQuerySchema)) query: ListConversationsQuery,
  ): Promise<ChatConversationListResponse> {
    // Bound to the tenant, the project and the person: another's cursor is refused.
    const viewer = this.viewer(request, projectId);
    const scope = listScope(viewer.tenantId, { ...query, projectId, userId: viewer.userId });
    const after =
      query.cursor === undefined
        ? undefined
        : this.cursors.decode(CONVERSATIONS, scope, query.cursor);
    const page = await this.database.withScope(viewer.scope, (tx) =>
      this.conversations.list(tx, viewer, { limit: query.limit, after }),
    );
    return {
      items: page.items,
      nextCursor: page.next === null ? null : this.cursors.encode(CONVERSATIONS, scope, page.next),
    };
  }

  @Route(openDirectMessageRoute)
  @RequirePermission('chat_dm:create', chatResource)
  async open(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(openDirectMessageRequestSchema)) body: OpenDirectMessageRequest,
  ): Promise<ChatConversation> {
    const open = () =>
      this.scoped(request, projectId, (tx, viewer) =>
        this.conversations.openDirectMessage(tx, viewer, body.targetUserId),
      );
    const result = await limited(reply, async () => {
      try {
        return await open();
      } catch (error) {
        // The other person opened it in the same moment: read theirs.
        if (!isUniqueViolation(error, 'chat_conversation_dm_uq')) throw error;
        return open();
      }
    });
    reply.status(result.created ? 201 : 200);
    return result.conversation;
  }

  @Route(listChatMessagesRoute)
  @RequirePermission('chat_dm:view', chatResource)
  messagesOf(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('conversationId', idPipe) conversationId: string,
    @Query(new ZodValidationPipe(listMessagesQuerySchema)) query: ListMessagesQuery,
  ): Promise<ChatMessageListResponse> {
    return this.scoped(request, projectId, (tx, viewer) =>
      this.messages.list(tx, viewer, conversationId, query),
    );
  }

  @Route(postChatMessageRoute)
  @RequirePermission('chat_message:create', chatResource)
  async post(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('conversationId', idPipe) conversationId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) key: string | undefined,
    @Body(new ZodValidationPipe(postMessageRequestSchema)) body: PostMessageRequest,
  ): Promise<ChatMessage> {
    const viewer = this.viewer(request, projectId);
    const result = await limited(reply, () =>
      asChatAnswer(() => this.commands.post(viewer, conversationId, body, key)),
    );
    reply.status(result.status);
    void reply.headers(result.headers);
    // Read again, as a repeat of the key must: the message as it is now, for a member.
    const message = await this.database.withScope(viewer.scope, (tx) =>
      this.messages.get(tx, result.messageId),
    );
    return this.tagged(reply, message);
  }

  @Route(editChatMessageRoute)
  @RequirePermission('chat_message:edit', chatResource)
  async edit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('messageId', idPipe) messageId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(editMessageRequestSchema)) body: EditMessageRequest,
  ): Promise<ChatMessage> {
    const version = parseIfMatch(ifMatch);
    return this.tagged(
      reply,
      await limited(reply, () =>
        this.scoped(request, projectId, (tx, viewer) =>
          this.messages.edit(tx, viewer, messageId, version, body.body),
        ),
      ),
    );
  }

  @Route(deleteChatMessageRoute)
  @RequirePermission('chat_message:delete', chatResource)
  async remove(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('messageId', idPipe) messageId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<ChatMessage> {
    const version = parseIfMatch(ifMatch);
    return this.tagged(
      reply,
      await this.scoped(request, projectId, (tx, viewer) =>
        this.messages.remove(tx, viewer, messageId, version),
      ),
    );
  }

  @Route(markChatReadRoute)
  @RequirePermission('chat_dm:view', chatResource)
  read(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('conversationId', idPipe) conversationId: string,
    @Body(new ZodValidationPipe(markReadRequestSchema)) body: MarkReadRequest,
  ): Promise<ChatConversation> {
    return this.scoped(request, projectId, (tx, viewer) =>
      this.conversations.read(tx, viewer, conversationId, body.lastReadSeq),
    );
  }

  private tagged(reply: FastifyReply, message: ChatMessage): ChatMessage {
    reply.header('etag', formatRowVersionEtag(message.rowVersion));
    return message;
  }

  /**
   * The caller on this project. A person whose seat is on another project, or who has none, has
   * no scope here and is refused.
   */
  private viewer(request: FastifyRequest, projectId: string): ChatViewer {
    const principal = getRequestPrincipal(request);
    const scope = getRequestScope(request);
    if (
      principal === undefined ||
      scope?.projectId !== projectId ||
      scope.userId === undefined ||
      scope.participantId === undefined
    ) {
      throw chatForbidden();
    }
    const { userId, participantId } = scope;
    return {
      principal,
      tenantId: principal.tenantId,
      projectId,
      userId,
      participantId,
      scope,
    };
  }

  private scoped<T>(
    request: FastifyRequest,
    projectId: string,
    work: (tx: TenantTransaction, viewer: ChatViewer) => Promise<T>,
  ): Promise<T> {
    const viewer = this.viewer(request, projectId);
    return asChatAnswer(() => this.database.withScope(viewer.scope, (tx) => work(tx, viewer)));
  }
}

/** Sends `Retry-After` with a refusal of the send limits. */
async function limited<T>(reply: FastifyReply, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ChatRateLimitedError) {
      void reply.header('retry-after', String(error.retryAfterSeconds));
    }
    throw error;
  }
}
