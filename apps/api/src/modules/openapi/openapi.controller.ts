import { Controller, Inject } from '@nestjs/common';
import { type OpenApiDocument, openApiRoute } from '@pm/contracts';
import { Route } from '../../platform/http/route.decorator.js';
import { OpenApiService } from './openapi.service.js';

@Controller()
export class OpenApiController {
  constructor(@Inject(OpenApiService) private readonly openApi: OpenApiService) {}

  @Route(openApiRoute)
  getDocument(): OpenApiDocument {
    return this.openApi.document;
  }
}
