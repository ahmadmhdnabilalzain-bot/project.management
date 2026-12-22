import { Injectable } from '@nestjs/common';
import {
  ALL_ROUTES,
  API_CONTRACT_VERSION,
  buildOpenApiDocument,
  type OpenApiDocument,
} from '@pm/contracts';

/** Holds the OpenAPI 3.1 document, generated once at startup from the route contracts. */
@Injectable()
export class OpenApiService {
  readonly document: OpenApiDocument;

  constructor() {
    this.document = buildOpenApiDocument(ALL_ROUTES, {
      title: 'Project Management API',
      version: API_CONTRACT_VERSION,
      description: 'UAE construction project-management platform.',
    });
  }
}
