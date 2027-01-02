import { Body, Controller, HttpCode, Inject, Param, Query, Req } from '@nestjs/common';
import {
  listPrecheckSettingsRoute,
  type PrecheckQuery,
  precheckQuerySchema,
  type PrecheckReport,
  type PrecheckSetting,
  precheckSettingSchema,
  type PrecheckSettings,
  readPrecheckRoute,
  runPrecheckRoute,
  savePrecheckSettingRoute,
} from '@pm/contracts';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
} from '../../../../platform/authz/index.js';
import { Route } from '../../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../../platform/http/zod-validation.pipe.js';
import { registerResource } from '../../register/drawing.resource.js';
import { assertMayMaintainIndex } from '../../spec-sections/spec-section.maintainers.js';
import { contextOf } from '../submittal.controller.js';
import { submittalRouteResource } from '../submittal.resource.js';
import { PrecheckService, type PrecheckTarget } from './precheck.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** HTTP transport of the checks: whoever reads a submittal reads its findings. */
@Controller()
export class PrecheckController {
  constructor(@Inject(PrecheckService) private readonly checks: PrecheckService) {}

  @Route(runPrecheckRoute)
  @RequirePermission('submittal:edit', submittalRouteResource('submittal:edit'))
  @HttpCode(200)
  run(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('submittalId', idPipe) submittalId: string,
  ): Promise<PrecheckReport> {
    return this.checks.run(target(request, projectId, submittalId));
  }

  @Route(readPrecheckRoute)
  @RequirePermission('submittal:view', submittalRouteResource('submittal:view'))
  read(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('submittalId', idPipe) submittalId: string,
    @Query(new ZodValidationPipe(precheckQuerySchema)) query: PrecheckQuery,
  ): Promise<PrecheckReport> {
    return this.checks.read(target(request, projectId, submittalId), query.revisionNo);
  }

  @Route(listPrecheckSettingsRoute)
  @RequirePermission('submittal:view', submittalRouteResource('submittal:view'))
  settings(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<PrecheckSettings> {
    return this.checks.settings({ caller: contextOf(request, projectId).caller, projectId });
  }

  @Route(savePrecheckSettingRoute)
  @RequirePermission('drawing:manage_register', registerResource)
  save(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(precheckSettingSchema)) body: PrecheckSetting,
  ): Promise<PrecheckSetting> {
    // The client's side and its consultants set the rules a contractor is held to (CR-14).
    assertMayMaintainIndex(getRequestPrincipal(request));
    return this.checks.save({ caller: contextOf(request, projectId).caller, projectId }, body);
  }
}

function target(request: FastifyRequest, projectId: string, submittalId: string): PrecheckTarget {
  const scope = getRequestScope(request);
  if (scope === undefined) throw new Error('A project route always has its scope.');
  return { ...contextOf(request, projectId), scope, projectId, submittalId };
}
