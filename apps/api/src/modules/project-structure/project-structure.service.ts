import { Inject, Injectable } from '@nestjs/common';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { Database } from '../../platform/database/database.js';
import { TreeRepository } from './tree.repository.js';
import { TreeService } from './tree.service.js';

/**
 * The project hierarchy: the WBS (what) and the location breakdown (where)
 * of a project. Other modules hang their records on node ids; the policy
 * service reads `locations.getSubtree` for location scopes.
 */
@Injectable()
export class ProjectStructureService {
  readonly wbs: TreeService;
  readonly locations: TreeService;

  constructor(
    @Inject(Database) database: Database,
    @InjectPinoLogger(ProjectStructureService.name) logger: PinoLogger,
  ) {
    this.wbs = new TreeService('wbs', database, new TreeRepository('wbs'), logger);
    this.locations = new TreeService('location', database, new TreeRepository('location'), logger);
  }
}
