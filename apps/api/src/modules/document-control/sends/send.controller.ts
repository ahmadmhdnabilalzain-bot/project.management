import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  confirmContactBodySchema,
  confirmContactRoute,
  contactListQuerySchema,
  createContactBodySchema,
  createContactRoute,
  createSendBodySchema,
  createPrintBodySchema,
  createPrintRoute,
  createSendRoute,
  listContactsRoute,
  listSendsRoute,
  PROBLEM_CODES,
  retireContactRoute,
  type ConfirmContactBody,
  type Contact,
  type ContactList,
  type CreateContactBody,
  type CreatePrintBody,
  type Print,
  type CreateSendBody,
  type Send,
  type SendList,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
} from '../../../platform/authz/index.js';
import { RequireStepUp } from '../../../platform/authz/step-up.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { IDEMPOTENCY_KEY_HEADER } from '../../../platform/idempotency/index.js';
import { submittalRouteResource } from '../submittals/submittal.resource.js';
import { SubcontractorSends, type SendAnswer, type SendCaller } from './send.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const listPipe = new ZodValidationPipe(contactListQuerySchema);
const createContactPipe = new ZodValidationPipe(createContactBodySchema);
const confirmPipe = new ZodValidationPipe(confirmContactBodySchema);

function callerOf(request: FastifyRequest, projectId: string): SendCaller {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  if (scope === undefined) throw new Error('A project route has no request scope.');
  return { principal, scope, projectId };
}

function answer<T>(reply: FastifyReply, result: SendAnswer<T>): T {
  reply.status(result.status).headers(result.headers);
  return result.body;
}

@Controller()
export class SubcontractorSendController {
  constructor(@Inject(SubcontractorSends) private readonly sends: SubcontractorSends) {}

  @Route(listContactsRoute)
  @RequirePermission(
    'subcontractor_contact:view',
    submittalRouteResource('subcontractor_contact:view'),
  )
  contacts(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(listPipe) query: z.infer<typeof contactListQuerySchema>,
  ): Promise<ContactList> {
    return this.sends.listContacts(callerOf(request, projectId), query['filter[organisationId]']);
  }

  @Route(createContactRoute)
  @RequirePermission(
    'subcontractor_contact:manage',
    submittalRouteResource('subcontractor_contact:manage'),
  )
  async addContact(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(createContactPipe) body: CreateContactBody,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
  ): Promise<Contact> {
    const caller = callerOf(request, projectId);
    return answer(reply, await this.sends.addContact(caller, body, { keyHeader }));
  }

  @Route(confirmContactRoute)
  @RequirePermission(
    'subcontractor_contact:manage',
    submittalRouteResource('subcontractor_contact:manage'),
  )
  @RequireStepUp({ minAcr: 'pm-password', maxAgeSeconds: 300 })
  async confirmContact(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contactId', idPipe) contactId: string,
    @Body(confirmPipe) body: ConfirmContactBody,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<Contact> {
    const caller = callerOf(request, projectId);
    const headers = { keyHeader, ifMatch };
    return answer(reply, await this.sends.confirmContact(caller, contactId, body, headers));
  }

  @Route(retireContactRoute)
  @RequirePermission(
    'subcontractor_contact:manage',
    submittalRouteResource('subcontractor_contact:manage'),
  )
  async retireContact(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contactId', idPipe) contactId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<Contact> {
    const caller = callerOf(request, projectId);
    const headers = { keyHeader, ifMatch };
    return answer(reply, await this.sends.retireContact(caller, contactId, headers));
  }

  @Route(listSendsRoute)
  @RequirePermission(
    'subcontractor_contact:view',
    submittalRouteResource('subcontractor_contact:view'),
  )
  list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('submittalId', idPipe) submittalId: string,
  ): Promise<SendList> {
    return this.sends.listSends(callerOf(request, projectId), submittalId);
  }

  @Route(createSendRoute)
  @RequirePermission(
    'submittal:send_subcontractor',
    submittalRouteResource('submittal:send_subcontractor'),
  )
  async send(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('submittalId', idPipe) submittalId: string,
    @Body(new ZodValidationPipe(createSendBodySchema)) body: CreateSendBody,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
  ): Promise<Send> {
    const caller = callerOf(request, projectId);
    return answer(reply, await this.sends.send(caller, submittalId, body, { keyHeader }));
  }

  @Route(createPrintRoute)
  @RequirePermission(
    'submittal:send_subcontractor',
    submittalRouteResource('submittal:send_subcontractor'),
  )
  async print(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('submittalId', idPipe) submittalId: string,
    @Body(new ZodValidationPipe(createPrintBodySchema)) body: CreatePrintBody,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
  ): Promise<Print> {
    const caller = callerOf(request, projectId);
    return answer(reply, await this.sends.print(caller, submittalId, body, { keyHeader }));
  }
}
