import { Global, Module } from '@nestjs/common';
import { BriefSections } from './brief-sections.js';

/** One registry of brief sections for the whole application. */
@Global()
@Module({
  providers: [{ provide: BriefSections, useFactory: () => new BriefSections() }],
  exports: [BriefSections],
})
export class BriefsModule {}
