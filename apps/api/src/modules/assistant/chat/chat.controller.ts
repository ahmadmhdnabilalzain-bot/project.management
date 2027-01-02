import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type AskAssistantRequest,
  askAssistantRequestSchema,
  askAssistantRoute,
  type AssistantConversationDetail,
  type AssistantConversationSummary,
  type AssistantDeletion,
  type AssistantFeedbackRequest,
  assistantFeedbackRequestSchema,
  type AssistantStatusResponse,
  type AssistantTurnResponse,
  deleteAssistantConversationRoute,
  deleteAssistantConversationsRoute,
  getAssistantConversationRoute,
  getAssistantStatusRoute,
  giveAssistantFeedbackRoute,
  listAssistantConversationsRoute,
  PROBLEM_CODES,
  renameAssistantConversationRequestSchema,
  type RenameAssistantConversationRequest,
  renameAssistantConversationRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
} from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import {
  IDEMPOTENCY_KEY_HEADER,
  parseIdempotencyKey,
} from '../../../platform/idempotency/index.js';
import { AssistantRateLimitedError } from '../assistant.errors.js';
import { projectAssistant } from '../assistant.resources.js';
import type { Asker } from './asker.js';
import { AssistantAskService } from './ask.service.js';
import { AssistantConversationService } from './conversation.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** The guard answers 401 and 403 first; this only protects a route wired without it. */
function askerOf(request: FastifyRequest, projectId: string): Asker {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  const { participantId, partyOrgId } = scope ?? {};
  if (!principal || !scope || participantId === undefined || partyOrgId === undefined) {
    throw new DomainError(PROBLEM_CODES.forbidden, 403, 'Not permitted.');
  }
  return { principal, projectId, scope: { ...scope, projectId, participantId, partyOrgId } };
}

/** HTTP transport of the chat (design §6.2). Everything here is the caller's own. */
@Controller()
export class AssistantChatController {
  constructor(
    @Inject(AssistantAskService) private readonly asking: AssistantAskService,
    @Inject(AssistantConversationService)
    private readonly conversations: AssistantConversationService,
  ) {}

  @Route(getAssistantStatusRoute)
  @RequirePermission('ai_assistant:use', projectAssistant)
  async status(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<AssistantStatusResponse> {
    return this.asking.status(askerOf(request, projectId));
  }

  @Route(askAssistantRoute)
  @RequirePermission('ai_assistant:use', projectAssistant)
  async ask(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Headers(IDEMPOTENCY_KEY_HEADER) key: string | undefined,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(askAssistantRequestSchema)) body: AskAssistantRequest,
  ): Promise<AssistantTurnResponse> {
    const requestKey = parseIdempotencyKey(key, 'required') ?? '';
    try {
      return await this.asking.ask(askerOf(request, projectId), requestKey, body);
    } catch (error) {
      if (error instanceof AssistantRateLimitedError) {
        void reply.header('retry-after', String(error.retryAfterSeconds));
      }
      throw error;
    }
  }

  @Route(listAssistantConversationsRoute)
  @RequirePermission('ai_assistant:use', projectAssistant)
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<{ items: AssistantConversationSummary[] }> {
    return this.conversations.list(askerOf(request, projectId));
  }

  @Route(getAssistantConversationRoute)
  @RequirePermission('ai_assistant:use', projectAssistant)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('conversationId', idPipe) conversationId: string,
  ): Promise<AssistantConversationDetail> {
    const found = await this.conversations.get(askerOf(request, projectId), conversationId);
    void reply.header('etag', formatRowVersionEtag(found.rowVersion));
    return found;
  }

  @Route(renameAssistantConversationRoute)
  @RequirePermission('ai_assistant:use', projectAssistant)
  async rename(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Headers('if-match') ifMatch: string | undefined,
    @Param('projectId', idPipe) projectId: string,
    @Param('conversationId', idPipe) conversationId: string,
    @Body(new ZodValidationPipe(renameAssistantConversationRequestSchema))
    body: RenameAssistantConversationRequest,
  ): Promise<AssistantConversationSummary> {
    const renamed = await this.conversations.rename(
      askerOf(request, projectId),
      conversationId,
      parseIfMatch(ifMatch),
      body.title,
    );
    void reply.header('etag', formatRowVersionEtag(renamed.rowVersion));
    return renamed;
  }

  @Route(deleteAssistantConversationRoute)
  @RequirePermission('ai_assistant:use', projectAssistant)
  async remove(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('conversationId', idPipe) conversationId: string,
  ): Promise<AssistantDeletion> {
    return this.conversations.remove(askerOf(request, projectId), conversationId);
  }

  @Route(deleteAssistantConversationsRoute)
  @RequirePermission('ai_assistant:use', projectAssistant)
  async removeAll(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<AssistantDeletion> {
    return this.conversations.removeAll(askerOf(request, projectId));
  }

  @Route(giveAssistantFeedbackRoute)
  @RequirePermission('ai_assistant:use', projectAssistant)
  async rate(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('turnId', idPipe) turnId: string,
    @Body(new ZodValidationPipe(assistantFeedbackRequestSchema)) body: AssistantFeedbackRequest,
  ): Promise<AssistantFeedbackRequest> {
    return this.conversations.rate(askerOf(request, projectId), turnId, body);
  }
}
