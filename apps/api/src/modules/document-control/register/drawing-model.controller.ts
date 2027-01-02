import { Controller, HttpCode, Inject, Param, Req } from '@nestjs/common';
import {
  getDrawingModelPartRoute,
  getDrawingModelRoute,
  PROBLEM_CODES,
  prepareDrawingModelAgainRoute,
} from '@pm/contracts';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  RequirePermission,
} from '../../../platform/authz/index.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { idParamSchema, partParamSchema, projectIdParamSchema } from './drawing.contract.js';
import { DrawingModelService } from './drawing-model.service.js';
import { drawingResource, registerResource } from './drawing.resource.js';
import type { DrawingCaller } from './drawing.service.js';

const projectPipe = new ZodValidationPipe(projectIdParamSchema);
const idPipe = new ZodValidationPipe(idParamSchema);
function callerOf(request: PrincipalRequest, projectId: string): DrawingCaller {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  const { tenantId, userId, orgId } = principal;
  return { tenantId, projectId, userId, orgId };
}

/** The 3D model of a revision. Seeing it on screen needs what seeing the drawing does. */
@Controller()
export class DrawingModelController {
  constructor(
    @Inject(DrawingModelService) private readonly service: DrawingModelService,
    @InjectPinoLogger('DrawingModelController') private readonly logger: PinoLogger,
  ) {}

  @Route(getDrawingModelRoute)
  @RequirePermission('drawing:view', registerResource)
  async model(
    @Req() request: PrincipalRequest,
    @Param('projectId', projectPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
  ) {
    return this.service.model(callerOf(request, projectId), drawingId, revisionId);
  }

  @Route(prepareDrawingModelAgainRoute)
  @RequirePermission('drawing:create', drawingResource)
  @HttpCode(200)
  async prepareAgain(
    @Req() request: PrincipalRequest,
    @Param('projectId', projectPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
  ) {
    const caller = callerOf(request, projectId);
    const state = await this.service.prepareAgain(caller, drawingId, revisionId);
    this.logger.info({ drawingId, revisionId }, 'Model asked to be prepared again');
    return state;
  }

  @Route(getDrawingModelPartRoute)
  @RequirePermission('drawing:view', registerResource)
  async part(
    @Req() request: PrincipalRequest,
    @Param('projectId', projectPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
    @Param('part', new ZodValidationPipe(partParamSchema)) part: number,
  ) {
    const caller = callerOf(request, projectId);
    const link = await this.service.partLink(caller, drawingId, revisionId, part);
    // The link holds the storage key and a signature: only who asked is logged, never the link.
    this.logger.info({ drawingId, revisionId, part }, 'Model part link issued');
    return link;
  }
}
