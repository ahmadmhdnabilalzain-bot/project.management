import { Module } from '@nestjs/common';
import type { ModuleSwitches } from '@pm/contracts';
import { PinoLogger } from 'nestjs-pino';
import { Database } from '../../platform/database/database.js';
import { MODULE_SWITCHES } from '../../platform/modules/module-switches.token.js';
import { SearchSourceRegistry, SearchSourcesModule } from '../../platform/search/index.js';
import { SearchController } from './search.controller.js';
import { SearchService } from './search.service.js';

/** The one search box (U-02). Modules register what is searched in `platform/search`. */
@Module({
  imports: [SearchSourcesModule],
  controllers: [SearchController],
  providers: [
    {
      provide: SearchService,
      inject: [Database, SearchSourceRegistry, MODULE_SWITCHES, PinoLogger],
      useFactory: (
        database: Database,
        sources: SearchSourceRegistry,
        switches: ModuleSwitches,
        logger: PinoLogger,
      ): SearchService => {
        logger.setContext(SearchService.name);
        return new SearchService({ database, sources, switches, logger });
      },
    },
  ],
})
export class SearchModule {}
