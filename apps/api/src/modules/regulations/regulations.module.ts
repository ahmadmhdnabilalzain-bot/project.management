import { Module } from '@nestjs/common';
import { loadCodeCorpus } from '@pm/regulations';
import { ProjectEmirateSource } from './project-emirate.js';
import { RegulationsController } from './regulations.controller.js';
import { RegulationsService } from './regulations.service.js';

/** The reference of construction rules, read by the members of a project. No table, no write. */
@Module({
  controllers: [RegulationsController],
  providers: [
    { provide: ProjectEmirateSource, useFactory: () => new ProjectEmirateSource() },
    {
      provide: RegulationsService,
      inject: [ProjectEmirateSource],
      // Loaded at start-up, so that a build without the knowledge base does not start.
      useFactory: (emirates: ProjectEmirateSource): RegulationsService =>
        new RegulationsService(loadCodeCorpus(), emirates),
    },
  ],
})
export class RegulationsModule {}
