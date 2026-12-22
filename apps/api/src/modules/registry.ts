import type { Type } from '@nestjs/common';
import { AttachmentsModule } from './attachments/attachments.module.js';
import { AttendanceDevicesModule } from './attendance-devices/attendance-devices.module.js';
import { AuthorityApprovalsModule } from './authority-approvals/authority-approvals.module.js';
import { DocumentControlModule } from './document-control/document-control.module.js';
import { HealthModule } from './health/health.module.js';
import { OpenApiModule } from './openapi/openapi.module.js';
import { NotificationsModule } from './platform/notifications/notifications.module.js';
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
 * Only the `MODULES` array is sorted, not the import lines above it (the sort is by class name,
 * and a path can sort differently). Platform modules (`src/platform/`) and
 * `ConfigModule.register(config)` stay in `app.module.ts`.
 */
export const MODULES: readonly Type<unknown>[] = [
  AttachmentsModule,
  AttendanceDevicesModule,
  AuthorityApprovalsModule,
  DocumentControlModule,
  HealthModule,
  NotificationsModule,
  OpenApiModule,
  ProjectStructureModule,
  QualityModule,
  TenancyModule,
];

/**
 * Modules that cannot be a plain class in `MODULES` because they are dynamic modules built from
 * config and wired conditionally in `app.module.ts`: class name -> why. `registry.test.ts` fails
 * when a name listed here is wired nowhere, and when a module on disk is in neither list.
 * Empty today. A dynamic module adds itself here with its reason and keeps its line in
 * `app.module.ts` (for example `AuthSessionModule`, which is only wired when the browser-session
 * settings are configured).
 */
export const DYNAMIC_MODULES: Readonly<Record<string, string>> = {};
