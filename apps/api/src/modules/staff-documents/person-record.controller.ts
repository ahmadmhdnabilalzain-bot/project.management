import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Param,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CompanyRoute, RequirePermission } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { ScanCommands } from './scan-commands.js';
import { companyActorOf } from './company-actor.js';
import { runOnce } from './company-command.js';
import { setNextLink } from './cursor.js';
import {
  type CreatePersonRecord,
  createPersonRecordSchema,
  type ListPersonRecordsQuery,
  listPersonRecordsQuerySchema,
  organisationParamSchema,
  type PatchPersonRecord,
  patchPersonRecordSchema,
  type PersonRecordList,
  type PersonRecordResponse,
  recordParamSchema,
  type SearchPersonRecords,
  searchPersonRecordsSchema,
} from '@pm/contracts';
import { companyPapers } from './documents.resources.js';
import { personRecordRoutes as routes } from '@pm/contracts';
import { offboardPersonRoute, type OffboardPerson, offboardPersonSchema } from '@pm/contracts';
import { PersonOffboardingService } from './person-offboarding.js';
import { PersonRecordService } from './person-record.service.js';

const organisation = new ZodValidationPipe(organisationParamSchema);
const record = new ZodValidationPipe(recordParamSchema);

/** HTTP transport for the people whose records a company holds. */
@Controller()
export class PersonRecordController {
  constructor(
    @Inject(PersonRecordService) private readonly service: PersonRecordService,
    @Inject(PersonOffboardingService) private readonly offboarding: PersonOffboardingService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(ScanCommands) private readonly scans: ScanCommands,
  ) {}

  @Route(routes.list)
  @CompanyRoute()
  @RequirePermission('worker:view', companyPapers)
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Query(new ZodValidationPipe(listPersonRecordsQuerySchema)) query: ListPersonRecordsQuery,
  ): Promise<PersonRecordList> {
    const list = await this.service.list(companyActorOf(request), query);
    setNextLink(reply, request.url, query, list.page.nextCursor);
    return list;
  }

  @Route(routes.search)
  @HttpCode(200)
  @CompanyRoute()
  @RequirePermission('worker:view', companyPapers)
  search(
    @Req() request: FastifyRequest,
    @Body(new ZodValidationPipe(searchPersonRecordsSchema)) body: SearchPersonRecords,
  ): Promise<PersonRecordList> {
    const { q, ...page } = body;
    return this.service.list(companyActorOf(request), page, q);
  }

  @Route(routes.get)
  @CompanyRoute()
  @RequirePermission('worker:view', companyPapers)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('personId', record) personId: string,
  ): Promise<PersonRecordResponse> {
    const person = await this.service.get(companyActorOf(request), personId);
    reply.header('etag', formatRowVersionEtag(person.rowVersion));
    return person;
  }

  @Route(routes.create)
  @CompanyRoute()
  @RequirePermission('worker:create', companyPapers)
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisation) organisationId: string,
    @Body(new ZodValidationPipe(createPersonRecordSchema)) body: CreatePersonRecord,
  ): Promise<PersonRecordResponse> {
    const actor = companyActorOf(request);
    const { residencyRegime: _regime, ...fingerprinted } = body;
    return runOnce(
      this.idempotency,
      actor,
      request,
      reply,
      { route: routes.create, pathParams: { organisationId }, body: fingerprinted, status: 201 },
      () => Promise.resolve(),
      (tx) => this.service.createIn(tx, actor, body),
    );
  }

  @Route(offboardPersonRoute)
  @HttpCode(200)
  @CompanyRoute()
  @RequirePermission('worker:offboard', companyPapers)
  async offboard(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisation) organisationId: string,
    @Param('personId', record) personId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(offboardPersonSchema)) body: OffboardPerson,
  ): Promise<PersonRecordResponse> {
    const actor = companyActorOf(request);
    const expected = parseIfMatch(ifMatch);
    const offboarded = runOnce(
      this.idempotency,
      actor,
      request,
      reply,
      { route: offboardPersonRoute, pathParams: { organisationId, personId }, body, status: 200 },
      (tx) => this.service.find(tx, personId),
      (tx) => this.offboarding.offboardIn(tx, actor, personId, expected, body.endOfServiceAt),
    );
    return this.scans.thenPurge(actor, offboarded);
  }

  @Route(routes.patch)
  @CompanyRoute()
  @RequirePermission('worker:edit', companyPapers)
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('personId', record) personId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(patchPersonRecordSchema)) body: PatchPersonRecord,
  ): Promise<PersonRecordResponse> {
    const changed = await this.service.update(
      companyActorOf(request),
      personId,
      parseIfMatch(ifMatch),
      body,
    );
    reply.header('etag', formatRowVersionEtag(changed.rowVersion));
    return changed;
  }
}
