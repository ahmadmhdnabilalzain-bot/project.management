import { Injectable } from '@nestjs/common';
import { API_CONTRACT_VERSION, buildOpenApiDocument, type OpenApiDocument } from '@pm/contracts';
import { API_ROUTES } from '../../api-routes.js';

/** Holds the OpenAPI 3.1 document, generated once at startup from the route contracts. */
@Injectable()
export class OpenApiService {
  readonly document: OpenApiDocument;

  constructor() {
    this.document = buildOpenApiDocument(API_ROUTES, {
      title: 'Project Management API',
      version: API_CONTRACT_VERSION,
      description: 'UAE construction project-management platform.',
    });
  }
}
