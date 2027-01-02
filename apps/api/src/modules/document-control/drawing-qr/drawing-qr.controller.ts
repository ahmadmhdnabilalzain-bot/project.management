import { Body, Controller, HttpCode, Inject } from '@nestjs/common';
import {
  drawingScanRequestSchema,
  scanDrawingCodeRoute,
  type DrawingScan,
  type DrawingScanRequest,
} from '@pm/contracts';
import { CurrentPrincipal } from '../../../platform/authz/current-principal.decorator.js';
import type { RequestPrincipal } from '../../../platform/authz/request-principal.js';
import { ReadByPost } from '../../../platform/authz/read-by-post.decorator.js';
import { RequireOwnData } from '../../../platform/authz/require-own-data.decorator.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { DrawingScanService } from './drawing-qr.service.js';

/**
 * A scan names no project, so the route is the caller's own: the service finds the project from the
 * code and then decides with the caller's seat on it. The code travels in the body, never in an
 * address that a log would keep.
 */
@Controller()
export class DrawingScanController {
  constructor(@Inject(DrawingScanService) private readonly service: DrawingScanService) {}

  @Route(scanDrawingCodeRoute)
  @HttpCode(200)
  @RequireOwnData('qr_code:scan')
  @ReadByPost()
  scan(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Body(new ZodValidationPipe(drawingScanRequestSchema)) body: DrawingScanRequest,
  ): Promise<DrawingScan> {
    const { tenantId, userId, orgId } = principal;
    return this.service.scan({ tenantId, userId, orgId }, body.token);
  }
}
