import { Controller, Inject, Query } from '@nestjs/common';
import {
  type MyMeetingsQuery,
  myMeetingsQuerySchema,
  type MyMeetingsResponse,
  myMeetingsRoute,
} from '@pm/contracts';
import { CurrentPrincipal } from '../../../platform/authz/current-principal.decorator.js';
import { type RequestPrincipal, RequireOwnData } from '../../../platform/authz/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { MyMeetingsService } from './my-meetings.service.js';

/** The person and the company come from the principal; the request only names a period. */
@Controller()
export class MyMeetingsController {
  constructor(@Inject(MyMeetingsService) private readonly meetings: MyMeetingsService) {}

  @Route(myMeetingsRoute)
  @RequireOwnData('meeting:view')
  async list(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Query(new ZodValidationPipe(myMeetingsQuerySchema)) query: MyMeetingsQuery,
  ): Promise<MyMeetingsResponse> {
    return { items: [...(await this.meetings.list(principal, query))] };
  }
}
