import type { DynamicModule, Type } from '@nestjs/common';
import type { ModuleSwitches, ProductModuleId } from '@pm/contracts';
import { createDisabledRoutesModule, controllersOf } from '../platform/modules/disabled-routes.js';
import { AssistantModule } from './assistant/assistant.module.js';
import { AttachmentsModule } from './attachments/attachments.module.js';
import { AttendanceDevicesModule } from './attendance-devices/attendance-devices.module.js';
import { AttendanceDevicesOffModule } from './attendance-devices/attendance-devices.off-module.js';
import { AuthorityApprovalsModule } from './authority-approvals/authority-approvals.module.js';
import { BlockersModule } from './blockers/blockers.module.js';
import { BoqModule } from './boq/boq.module.js';
import { CertificatesModule } from './certificates/index.js';
import { ChatModule } from './chat/chat.module.js';
import { CommercialTermsModule } from './commercial-terms/commercial-terms.module.js';
import { ContractsModule } from './contracts/contracts.module.js';
import { DashboardsModule } from './dashboards/dashboards.module.js';
import { DocumentControlModule } from './document-control/document-control.module.js';
import { ExportsModule } from './exports/index.js';
import { FormsModule } from './forms/forms.module.js';
import { HandoverModule } from './handover/handover.module.js';
import { HealthModule } from './health/health.module.js';
import { ModuleSwitchesModule } from './module-switches/module-switches.module.js';
import { NcrModule } from './quality/ncr/ncr.module.js';
import { OpenApiModule } from './openapi/openapi.module.js';
import { NotificationsModule } from './platform/notifications/notifications.module.js';
import { ProgressModule } from './progress/progress.module.js';
import { ProjectStructureModule } from './project-structure/project-structure.module.js';
import { OrgChartModule } from './platform/org-chart/org-chart.module.js';
import { ResponsibilityModule } from './platform/responsibility/responsibility.module.js';
import { TenderingModule } from './tendering/tendering.module.js';
import { PaymentClaimsModule } from './payment-claims/payment-claims.module.js';
import { QualityModule } from './quality/quality.module.js';
import { WorkflowModule } from './platform/workflow/workflow.module.js';
import { RegulationsModule } from './regulations/regulations.module.js';
import { RosterModule } from './roster/roster.module.js';
import { SearchModule } from './search/search.module.js';
import { SignaturesModule } from './signatures/signatures.module.js';
import { SigningModule } from './signatures/signing.module.js';
import { SiteModule } from './site/site.module.js';
import { StaffDocumentsModule } from './staff-documents/staff-documents.module.js';
import { TenancyModule } from './tenancy/tenancy.module.js';
import { SubcontractsModule } from './subcontracts/index.js';
import { VariationsModule } from './variations/variations.module.js';

export interface RegisteredModule {
  /** The product module this Nest module belongs to (`PRODUCT_MODULES` in `@pm/contracts`). */
  readonly id: ProductModuleId;
  readonly module: Type<unknown>;
  /** What the module still does while off. Its routes get no `MODULE_DISABLED` stub. */
  readonly whenOff?: Type<unknown>;
}

/**
 * Every feature module of `apps/api/src/modules/`, in one place.
 *
 * Adding a module is one import line and one entry below, kept in alphabetical order of the class
 * name, so two parallel PRs that each add a module conflict on at most a line that
 * is easy to resolve. `registry.test.ts` fails when the array is not sorted, lists a module
 * twice, or misses a directory that has a `*.module.ts`. Do not set `merge=union` on this file:
 * a union merge can silently produce a duplicate or broken entry.
 *
 * Only the `REGISTRY` array is sorted, not the import lines above it (the sort is by class name,
 * and a path can sort differently). Platform modules (`src/platform/`) and
 * `ConfigModule.register(config)` stay in `app.module.ts`.
 */
export const REGISTRY: readonly RegisteredModule[] = [
  { id: 'assistant', module: AssistantModule },
  { id: 'attachments', module: AttachmentsModule },
  { id: 'attendance', module: AttendanceDevicesModule, whenOff: AttendanceDevicesOffModule },
  { id: 'authority-approvals', module: AuthorityApprovalsModule },
  { id: 'blockers', module: BlockersModule },
  { id: 'boq', module: BoqModule },
  { id: 'payment-claims', module: CertificatesModule },
  { id: 'chat', module: ChatModule },
  { id: 'commercial-terms', module: CommercialTermsModule },
  { id: 'contracts', module: ContractsModule },
  { id: 'dashboards', module: DashboardsModule },
  { id: 'document-control', module: DocumentControlModule },
  { id: 'exports', module: ExportsModule },
  { id: 'forms', module: FormsModule },
  { id: 'handover', module: HandoverModule },
  { id: 'health', module: HealthModule },
  { id: 'module-switches', module: ModuleSwitchesModule },
  { id: 'quality', module: NcrModule },
  { id: 'notifications', module: NotificationsModule },
  { id: 'openapi', module: OpenApiModule },
  { id: 'org-chart', module: OrgChartModule },
  { id: 'payment-claims', module: PaymentClaimsModule },
  { id: 'progress', module: ProgressModule },
  { id: 'project-structure', module: ProjectStructureModule },
  { id: 'quality', module: QualityModule },
  { id: 'regulations', module: RegulationsModule },
  { id: 'responsibility', module: ResponsibilityModule },
  { id: 'roster', module: RosterModule },
  { id: 'search', module: SearchModule },
  { id: 'signatures', module: SignaturesModule },
  { id: 'signatures', module: SigningModule },
  { id: 'site', module: SiteModule },
  { id: 'staff-documents', module: StaffDocumentsModule },
  { id: 'subcontracts', module: SubcontractsModule },
  { id: 'tenancy', module: TenancyModule },
  { id: 'tendering', module: TenderingModule },
  { id: 'variations', module: VariationsModule },
  { id: 'workflow', module: WorkflowModule },
];

export const MODULES: readonly Type<unknown>[] = REGISTRY.map((entry) => entry.module);

/**
 * What `app.module.ts` imports on this installation: a module that is off is replaced by its
 * off-behaviour (if it declares one) and by refusing stubs for its other routes.
 */
export function modulesFor(switches: ModuleSwitches): (Type<unknown> | DynamicModule)[] {
  return REGISTRY.flatMap(({ id, module, whenOff }) => {
    if (switches.isEnabled(id)) return [module];
    const stubs = createDisabledRoutesModule(id, module, whenOff ? controllersOf(whenOff) : []);
    return whenOff ? [whenOff, stubs] : [stubs];
  });
}

/**
 * Modules that cannot be a plain class in `MODULES` because they are dynamic modules built from
 * config and wired conditionally in `app.module.ts`: class name -> why. `registry.test.ts` fails
 * when a name listed here is wired nowhere, and when a module on disk is in neither list.
 * A dynamic module adds itself here with its reason and keeps its line in `app.module.ts`.
 */
export const DYNAMIC_MODULES: Readonly<Record<string, string>> = {
  AuthSessionModule:
    'built from config.auth and wired only when the browser-session settings are set (ADR-0011)',
};
