import { Body, Controller, Inject, Param, Req } from '@nestjs/common';
import {
  listRoutingRulesRoute,
  type RoutingRuleChange,
  routingRuleChangeSchema,
  type RoutingRules,
  saveRoutingRuleRoute,
} from '@pm/contracts';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getRequestPrincipal, RequirePermission } from '../../../../platform/authz/index.js';
import { Route } from '../../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../../platform/http/zod-validation.pipe.js';
import { registerResource } from '../../register/drawing.resource.js';
import { assertMayMaintainIndex } from '../../spec-sections/spec-section.maintainers.js';
import { contextOf } from '../submittal.controller.js';
import { submittalRouteResource } from '../submittal.resource.js';
import { RoutingRuleService } from './routing-rule.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

@Controller()
export class RoutingRuleController {
  constructor(@Inject(RoutingRuleService) private readonly rules: RoutingRuleService) {}

  @Route(listRoutingRulesRoute)
  @RequirePermission('submittal:view', submittalRouteResource('submittal:view'))
  list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<RoutingRules> {
    return this.rules.list({ caller: contextOf(request, projectId).caller, projectId });
  }

  @Route(saveRoutingRuleRoute)
  @RequirePermission('drawing:manage_register', registerResource)
  save(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(routingRuleChangeSchema)) body: RoutingRuleChange,
  ): Promise<RoutingRules> {
    // The client's side and its consultants say who reviews; a contractor never picks (CR-6).
    assertMayMaintainIndex(getRequestPrincipal(request));
    return this.rules.save({ caller: contextOf(request, projectId).caller, projectId }, body);
  }
}
