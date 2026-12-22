import { Inject, Injectable } from '@nestjs/common';
import { buildOpenApiDocument, type OpenApiDocument } from '@pm/contracts';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { API_ROUTES } from '../../api-routes.js';

/** Holds the OpenAPI 3.1 document, generated once at startup from the route contracts. */
@Injectable()
export class OpenApiService {
  readonly document: OpenApiDocument;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.document = buildOpenApiDocument(API_ROUTES, {
      title: 'Project Management API',
      version: config.version,
      description: 'UAE construction project-management platform.',
    });
  }
}
