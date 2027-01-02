import {
  addStampVersionSchema,
  authoriseSignatorySchema,
  createStampSchema,
  revokeStampSchema,
  stampRoutes as routes,
  type AddStampVersion,
  type AuthoriseSignatory,
  type CreateStamp,
  type RevokeStamp,
  type Stamp,
  type StampCandidates,
  type StampList,
} from '@pm/contracts';
import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CompanyRoute, RequirePermission, RequireStepUp } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyService,
  type IdempotentRequest,
  parseIdempotencyKey,
  type StoredResponse,
} from '../../../platform/idempotency/index.js';
import { ownStamps, type StampActor, stampActorOf, stampScope } from './stamp.actor.js';
import { prepareStampImage } from './stamp-image.js';
import { StampService } from './stamp.service.js';

const id = new ZodValidationPipe(z.uuid());
const versionNumber = new ZodValidationPipe(z.coerce.number().int().positive().max(1_000_000));
/** Putting a stamp into use or out of it needs a sign-in of the last five minutes. */
const FRESH_SIGN_IN = { minAcr: 'pm-password', maxAgeSeconds: 300 } as const;

/** HTTP transport for the register of the acting company's stamps. */
@Controller()
export class StampController {
  constructor(
    @Inject(StampService) private readonly service: StampService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(routes.list)
  @CompanyRoute()
  @RequirePermission('stamp:view', ownStamps)
  async list(@Req() request: FastifyRequest): Promise<StampList> {
    return { items: await this.service.list(stampActorOf(request)) };
  }

  @Route(routes.candidates)
  @CompanyRoute()
  @RequirePermission('stamp:manage', ownStamps)
  async candidates(@Req() request: FastifyRequest): Promise<StampCandidates> {
    return { items: await this.service.candidates(stampActorOf(request)) };
  }

  @Route(routes.get)
  @CompanyRoute()
  @RequirePermission('stamp:view', ownStamps)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('stampId', id) stampId: string,
  ): Promise<Stamp> {
    return versioned(reply, await this.service.get(stampActorOf(request), stampId));
  }

  @Route(routes.image)
  @CompanyRoute()
  @RequirePermission('stamp:view', ownStamps)
  async image(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('stampId', id) stampId: string,
    @Param('versionNo', versionNumber) versionNo: number,
  ): Promise<Buffer> {
    const image = await this.service.image(stampActorOf(request), stampId, versionNo);
    reply.header('content-type', 'image/png').header('cache-control', 'private, no-store');
    return image;
  }

  @Route(routes.create)
  @CompanyRoute()
  @RequirePermission('stamp:manage', ownStamps)
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Body(new ZodValidationPipe(createStampSchema)) body: CreateStamp,
  ): Promise<Stamp> {
    const actor = stampActorOf(request);
    const key = parseIdempotencyKey(keyHeader, 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const prepared = prepareStampImage(body.imageBase64);
    const keyed: IdempotentRequest = {
      tenantId: actor.tenantId,
      userId: actor.userId,
      scope: stampScope(actor),
      key,
      // The digest stands for the image, which is not copied into the stored request.
      fingerprint: fingerprintRequest({
        method: 'POST',
        routeTemplate: routes.create.path,
        pathParams: {},
        body: { ...body, imageBase64: prepared.image.sha256 },
      }),
    };
    // A repeat is answered without the scanner, which the first answer no longer needs.
    const stored = await this.idempotency.replay(keyed);
    if (stored !== null) return this.created(reply, stored, true);
    const image = await this.service.readImage(actor, prepared);
    const { response, replayed } = await this.idempotency.execute(keyed, async (tx) => ({
      status: 201,
      headers: { 'content-type': 'application/json' },
      body: await this.service.create(tx, actor, body, image),
    }));
    return this.created(reply, response, replayed);
  }

  /** The stamp as it was made, also when the request is repeated after a later change. */
  private created(reply: FastifyReply, response: StoredResponse, replayed: boolean): Stamp {
    void reply.status(response.status);
    if (replayed) reply.header('idempotent-replayed', 'true');
    return versioned(reply, response.body as Stamp);
  }

  @Route(routes.addVersion)
  @CompanyRoute()
  @RequirePermission('stamp:manage', ownStamps)
  @RequireStepUp(FRESH_SIGN_IN)
  async addVersion(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('stampId', id) stampId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(addStampVersionSchema)) body: AddStampVersion,
  ): Promise<Stamp> {
    const actor = stampActorOf(request);
    const expected = parseIfMatch(ifMatch);
    const image = await this.service.readImage(actor, prepareStampImage(body.imageBase64));
    return this.answer(reply, this.service.addVersion(actor, stampId, expected, body, image));
  }

  @Route(routes.activate)
  @CompanyRoute()
  @RequirePermission('stamp:manage', ownStamps)
  @RequireStepUp(FRESH_SIGN_IN)
  activate(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('stampId', id) stampId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<Stamp> {
    const actor: StampActor = stampActorOf(request);
    return this.answer(reply, this.service.activate(actor, stampId, parseIfMatch(ifMatch)));
  }

  @Route(routes.revoke)
  @CompanyRoute()
  @RequirePermission('stamp:revoke', ownStamps)
  @RequireStepUp(FRESH_SIGN_IN)
  revoke(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('stampId', id) stampId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(revokeStampSchema)) body: RevokeStamp,
  ): Promise<Stamp> {
    const actor = stampActorOf(request);
    return this.answer(reply, this.service.revoke(actor, stampId, parseIfMatch(ifMatch), body));
  }

  @Route(routes.revokeVersion)
  @CompanyRoute()
  @RequirePermission('stamp:revoke', ownStamps)
  @RequireStepUp(FRESH_SIGN_IN)
  revokeVersion(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('stampId', id) stampId: string,
    @Param('versionNo', versionNumber) versionNo: number,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(revokeStampSchema)) body: RevokeStamp,
  ): Promise<Stamp> {
    const actor = stampActorOf(request);
    const expected = parseIfMatch(ifMatch);
    return this.answer(
      reply,
      this.service.revokeVersion(actor, stampId, expected, versionNo, body),
    );
  }

  @Route(routes.authorise)
  @CompanyRoute()
  @RequirePermission('stamp:manage', ownStamps)
  authorise(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('stampId', id) stampId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(authoriseSignatorySchema)) body: AuthoriseSignatory,
  ): Promise<Stamp> {
    const actor = stampActorOf(request);
    return this.answer(reply, this.service.authorise(actor, stampId, parseIfMatch(ifMatch), body));
  }

  @Route(routes.removeSignatory)
  @CompanyRoute()
  @RequirePermission('stamp:manage', ownStamps)
  removeSignatory(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('stampId', id) stampId: string,
    @Param('userId', id) userId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<Stamp> {
    const actor = stampActorOf(request);
    const expected = parseIfMatch(ifMatch);
    return this.answer(reply, this.service.removeSignatory(actor, stampId, expected, userId));
  }

  private async answer(reply: FastifyReply, work: Promise<Stamp>): Promise<Stamp> {
    void reply.status(200);
    return versioned(reply, await work);
  }
}

const versioned = (reply: FastifyReply, stamp: Stamp): Stamp => {
  reply.header('etag', formatRowVersionEtag(stamp.rowVersion));
  return stamp;
};
