import { Inject, Injectable } from '@nestjs/common';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { Database } from '../../platform/database/database.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { StructureNodeCommands } from './structure-node.commands.js';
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
  /** The HTTP-facing create and rename of each tree: idempotent create, `If-Match` rename. */
  readonly wbsCommands: StructureNodeCommands;
  readonly locationCommands: StructureNodeCommands;

  constructor(
    @Inject(Database) database: Database,
    @Inject(IdempotencyService) idempotency: IdempotencyService,
    @InjectPinoLogger(ProjectStructureService.name) logger: PinoLogger,
  ) {
    this.wbs = new TreeService('wbs', database, new TreeRepository('wbs'), logger);
    this.locations = new TreeService('location', database, new TreeRepository('location'), logger);
    this.wbsCommands = new StructureNodeCommands('wbs', this.wbs, idempotency, logger);
    this.locationCommands = new StructureNodeCommands(
      'location',
      this.locations,
      idempotency,
      logger,
    );
  }
}
