import { Controller, Inject, Param } from '@nestjs/common';
import { z } from 'zod';
import { CurrentPrincipal } from '../../platform/authz/current-principal.decorator.js';
import { RequirePermission, type RequestPrincipal } from '../../platform/authz/index.js';
import { Database } from '../../platform/database/database.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { PresenceReads } from '../attendance-presence/index.js';
import { type Headcount, headcountRoute } from './headcount.contract.js';
import { readHeadcount } from './headcount.read.js';
import { headcountResource } from './headcount.resource.js';

/** HTTP transport of the headcount. What may be published is decided in the database. */
@Controller()
export class HeadcountController {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(PresenceReads) private readonly presence: PresenceReads,
  ) {}

  @Route(headcountRoute)
  @RequirePermission('attendance_headcount:view', headcountResource)
  headcount(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Param('projectId', new ZodValidationPipe(z.uuid())) projectId: string,
  ): Promise<Headcount> {
    return readHeadcount(this.database, this.presence, principal, projectId);
  }
}
