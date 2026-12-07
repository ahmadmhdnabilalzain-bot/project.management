import { Controller, Inject } from '@nestjs/common';
import { type OpenApiDocument, openApiRoute } from '@pm/contracts';
import { Public } from '../../platform/authz/public.decorator.js';
import { Route } from '../../platform/http/route.decorator.js';
import { OpenApiService } from './openapi.service.js';

/** The OpenAPI document is public by design. */
@Controller()
export class OpenApiController {
  constructor(@Inject(OpenApiService) private readonly openApi: OpenApiService) {}

  @Public()
  @Route(openApiRoute)
  getDocument(): OpenApiDocument {
    return this.openApi.document;
  }
}
