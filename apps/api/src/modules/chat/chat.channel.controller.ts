/** HTTP transport of project channels: identify the caller, open the scope, call the service. */
import { Body, Controller, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type ChatConversation,
  type ChatMemberListResponse,
  createChannelRequestSchema,
  createChatChannelRoute,
  type CreateChannelRequest,
  idParamSchema,
  listChatMembersRoute,
  putChannelMemberRequestSchema,
  putChatChannelMemberRoute,
  type PutChannelMemberRequest,
  removeChatChannelMemberRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { RequirePermission } from '../../platform/authz/index.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { ChatChannels } from './chat.channels.js';
import type { ChatViewer } from './chat.model.js';
import { chatResource } from './chat.resource.js';
import { asViewer, limited, viewerOf } from './chat.viewer.js';

const idPipe = new ZodValidationPipe(idParamSchema);

@Controller()
export class ChatChannelController {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ChatChannels) private readonly channels: ChatChannels,
  ) {}

  @Route(createChatChannelRoute)
  @RequirePermission('chat_channel:create', chatResource)
  @HttpCode(201)
  create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createChannelRequestSchema)) body: CreateChannelRequest,
  ): Promise<ChatConversation> {
    return limited(reply, () =>
      this.scoped(request, projectId, (tx, viewer) =>
        this.channels.create(tx, viewer, body.title, body.memberIds),
      ),
    );
  }

  @Route(listChatMembersRoute)
  @RequirePermission('chat_channel:view', chatResource)
  async members(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('conversationId', idPipe) conversationId: string,
  ): Promise<ChatMemberListResponse> {
    return {
      items: await this.scoped(request, projectId, (tx, viewer) =>
        this.channels.members(tx, viewer, conversationId),
      ),
    };
  }

  // Whether the caller administers this channel is the database's answer.
  @Route(putChatChannelMemberRoute)
  @RequirePermission('chat_channel:view', chatResource)
  async put(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('conversationId', idPipe) conversationId: string,
    @Param('userId', idPipe) userId: string,
    @Body(new ZodValidationPipe(putChannelMemberRequestSchema)) body: PutChannelMemberRequest,
  ): Promise<ChatMemberListResponse> {
    return {
      items: await this.scoped(request, projectId, (tx, viewer) =>
        this.channels.put(tx, viewer, conversationId, userId, body.role),
      ),
    };
  }

  @Route(removeChatChannelMemberRoute)
  @RequirePermission('chat_channel:view', chatResource)
  @HttpCode(204)
  remove(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('conversationId', idPipe) conversationId: string,
    @Param('userId', idPipe) userId: string,
  ): Promise<void> {
    return this.scoped(request, projectId, (tx, viewer) =>
      this.channels.remove(tx, viewer, conversationId, userId),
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
