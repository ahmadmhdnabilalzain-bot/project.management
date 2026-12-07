import type { Type } from '@nestjs/common';
import { AttachmentsModule } from './attachments/attachments.module.js';
import { DocumentControlModule } from './document-control/document-control.module.js';
import { HealthModule } from './health/health.module.js';
import { OpenApiModule } from './openapi/openapi.module.js';
import { ProjectStructureModule } from './project-structure/project-structure.module.js';
import { QualityModule } from './quality/quality.module.js';
import { TenancyModule } from './tenancy/tenancy.module.js';

/**
 * Every feature module of `apps/api/src/modules/`, in one place.
 *
 * Adding a module is one import line and one array line below, both kept in alphabetical order
 * of the class name, so two parallel PRs that each add a module conflict on at most a line that
 * is easy to resolve. `registry.test.ts` fails when the array is not sorted, lists a module
 * twice, or misses a directory that has a `*.module.ts`. Do not set `merge=union` on this file:
 * a union merge can silently produce a duplicate or broken entry.
 *
 * Platform modules (`src/platform/`) and `ConfigModule.register(config)` stay in `app.module.ts`.
 */
export const MODULES: readonly Type<unknown>[] = [
  AttachmentsModule,
  DocumentControlModule,
  HealthModule,
  OpenApiModule,
  ProjectStructureModule,
  QualityModule,
  TenancyModule,
];
