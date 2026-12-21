import { Module } from '@nestjs/common';
import { NumberingService } from '../../platform/numbering/index.js';
import { PlatformQualityNumbering, QualityNumbering } from './quality.numbering.js';

/**
 * Quality: inspections (WIR and MIR), NCRs and snags (spec 04, design `docs/design/04-quality.md`).
 * Skeleton only: no controllers, services or tables yet. Slices S2 onward add them inside this
 * directory. References come from the platform `NumberingService` through the `QualityNumbering`
 * port. Registered in `modules/registry.ts`.
 */
@Module({
  providers: [
    {
      provide: QualityNumbering,
      inject: [NumberingService],
      useFactory: (numbering: NumberingService): QualityNumbering =>
        new PlatformQualityNumbering(numbering),
    },
  ],
  exports: [QualityNumbering],
})
export class QualityModule {}
