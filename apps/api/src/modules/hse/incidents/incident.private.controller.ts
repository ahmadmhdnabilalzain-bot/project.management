import { Body, Controller, Header, Inject, Param, Req } from '@nestjs/common';
import {
  getInjuredPersonRoute,
  getInjuryMedicalRoute,
  type InjuredPerson,
  injuredPersonSchema,
  type InjuryMedical,
  injuryMedicalSchema,
  type PrivateRecorded,
  recordInjuredPersonRoute,
  recordInjuryMedicalRoute,
} from '@pm/contracts';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
} from '../../../platform/authz/index.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import type { Caller } from '../hse.commands.js';
import { hseForbidden } from '../hse.errors.js';
import { anywhereRoute } from '../hse.resource.js';
import { IncidentPrivateService } from './incident.private.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** No idempotency key here: a stored answer or request would keep health data in the clear. */
@Controller()
export class IncidentPrivateController {
  constructor(
    @Inject(IncidentPrivateService) private readonly service: IncidentPrivateService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(recordInjuredPersonRoute)
  @RequirePermission('incident:create', anywhereRoute('incident:create'))
  async recordPerson(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
    @Param('caseId', idPipe) caseId: string,
    @Body(new ZodValidationPipe(injuredPersonSchema)) values: InjuredPerson,
  ): Promise<PrivateRecorded> {
    await this.run(request, projectId, (tx, caller) =>
      this.service.record(tx, caller, { incidentId, caseId }, { mode: 'person', values }),
    );
    return { caseId };
  }

  @Route(recordInjuryMedicalRoute)
  @RequirePermission('incident:view_medical', anywhereRoute('incident:view_medical'))
  async recordMedical(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
    @Param('caseId', idPipe) caseId: string,
    @Body(new ZodValidationPipe(injuryMedicalSchema)) values: InjuryMedical,
  ): Promise<PrivateRecorded> {
    await this.run(request, projectId, (tx, caller) =>
      this.service.record(tx, caller, { incidentId, caseId }, { mode: 'medical', values }),
    );
    return { caseId };
  }

  @Route(getInjuredPersonRoute)
  @Header('cache-control', 'no-store')
  @RequirePermission('incident:view_person', anywhereRoute('incident:view_person'))
  async person(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
    @Param('caseId', idPipe) caseId: string,
  ): Promise<InjuredPerson> {
    return this.run(request, projectId, (tx, caller) =>
      this.service.person(tx, caller, { incidentId, caseId }),
    );
  }

  @Route(getInjuryMedicalRoute)
  @Header('cache-control', 'no-store')
  @RequirePermission('incident:view_medical', anywhereRoute('incident:view_medical'))
  async medical(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
    @Param('caseId', idPipe) caseId: string,
  ): Promise<InjuryMedical> {
    return this.run(request, projectId, (tx, caller) =>
      this.service.medical(tx, caller, { incidentId, caseId }),
    );
  }

  private run<T>(
    request: FastifyRequest,
    projectId: string,
    work: (tx: TenantTransaction, caller: Caller) => Promise<T>,
  ): Promise<T> {
    const principal = getRequestPrincipal(request);
    const scope = getRequestScope(request);
    // The guard answers 401 first; this only protects a route wired without it.
    if (principal === undefined || scope === undefined) throw hseForbidden();
    return this.database.withScope(scope, (tx) => work(tx, { principal, projectId }));
  }
}
