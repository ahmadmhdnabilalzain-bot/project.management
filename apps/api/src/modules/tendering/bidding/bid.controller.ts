import { Body, Controller, HttpCode, HttpStatus, Inject, Param, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { BidderRoute } from '../../../platform/authz/bidder-route.decorator.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { idParamSchema } from '../tendering.contract.js';
import {
  getOwnBidRoute,
  type OwnBidResponse,
  ownBidSchema,
  type SaveBidDraftRequest,
  saveBidDraftRequestSchema,
  saveBidDraftRoute,
  type SavedBidResponse,
  savedBidSchema,
  type SubmitBidRequest,
  submitBidRequestSchema,
  submitBidRoute,
  type WithdrawnBidResponse,
  withdrawBidRoute,
  withdrawnBidSchema,
} from './bid.contract.js';
import { type BidderCaller, BidService, type SavedBid } from './bid.service.js';
import { bidderCaller } from './bidder-caller.js';

const iso = (value: string | Date | null) =>
  value === null ? null : new Date(value).toISOString();

const answered = (bid: SavedBid): SavedBidResponse =>
  savedBidSchema.parse({ ...bid, submittedAt: iso(bid.submittedAt) });

/** HTTP transport of a company's work on its own bid (design `tender.md` 7.2). */
@Controller()
export class BidController {
  constructor(@Inject(BidService) private readonly bids: BidService) {}

  @Route(getOwnBidRoute)
  @BidderRoute()
  async own(
    @Req() request: FastifyRequest,
    @Param('projectId', new ZodValidationPipe(idParamSchema)) projectId: string,
    @Param('tenderId', new ZodValidationPipe(idParamSchema)) tenderId: string,
  ): Promise<OwnBidResponse> {
    const bid = await this.bids.read(bidderCaller(request, projectId, tenderId));
    return ownBidSchema.parse({ bid: { ...bid, submittedAt: iso(bid.submittedAt) } });
  }

  @Route(saveBidDraftRoute)
  @BidderRoute('tender_bid:edit')
  @HttpCode(HttpStatus.OK)
  async saveDraft(
    @Req() request: FastifyRequest,
    @Param('projectId', new ZodValidationPipe(idParamSchema)) projectId: string,
    @Param('tenderId', new ZodValidationPipe(idParamSchema)) tenderId: string,
    @Body(new ZodValidationPipe(saveBidDraftRequestSchema)) body: SaveBidDraftRequest,
  ): Promise<SavedBidResponse> {
    const caller: BidderCaller = bidderCaller(request, projectId, tenderId);
    return answered(await this.bids.saveDraft(caller, body));
  }

  @Route(submitBidRoute)
  @BidderRoute('tender_bid:submit')
  @HttpCode(HttpStatus.OK)
  async submit(
    @Req() request: FastifyRequest,
    @Param('projectId', new ZodValidationPipe(idParamSchema)) projectId: string,
    @Param('tenderId', new ZodValidationPipe(idParamSchema)) tenderId: string,
    @Body(new ZodValidationPipe(submitBidRequestSchema)) body: SubmitBidRequest,
  ): Promise<SavedBidResponse> {
    return answered(
      await this.bids.submit(bidderCaller(request, projectId, tenderId), body.version),
    );
  }

  @Route(withdrawBidRoute)
  @BidderRoute('tender_bid:withdraw')
  @HttpCode(HttpStatus.OK)
  async withdraw(
    @Req() request: FastifyRequest,
    @Param('projectId', new ZodValidationPipe(idParamSchema)) projectId: string,
    @Param('tenderId', new ZodValidationPipe(idParamSchema)) tenderId: string,
  ): Promise<WithdrawnBidResponse> {
    const bid = await this.bids.withdraw(bidderCaller(request, projectId, tenderId));
    return withdrawnBidSchema.parse({ ...bid, withdrawnAt: iso(bid.withdrawnAt) });
  }
}
