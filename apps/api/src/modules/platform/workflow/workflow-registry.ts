import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { ModuleDisabledError } from '../../../platform/modules/module-disabled.error.js';
import { WorkflowUsageError } from './domain/errors.js';
import { WorkflowPortMissingError } from './missing-ports.js';
import type { AssigneeContext, Candidate, StepDefinition } from './domain/index.js';
import type { AssigneeResolver, ModuleRegistry, WorkflowModulePort } from './ports.js';

/** A template key a record module runs, and what a project's own version of it must keep. */
export interface TemplateContract {
  readonly templateKey: string;
  /** Step keys the module reads by name. */
  readonly requiredSteps: readonly string[];
}

/** What a record module gives the engine for one record type. */
export interface WorkflowRegistration {
  readonly recordType: string;
  readonly module: WorkflowModulePort;
  /** Who may act on a step of this record type. */
  readonly resolver: AssigneeResolver;
  /**
   * Every template key the module runs. A key is known before its template exists, because a
   * module publishes a chain when it first needs it.
   */
  readonly templateKeys: readonly string[];
  /** The templates a project may publish its own version of. */
  readonly templates?: readonly TemplateContract[];
}

/**
 * The record modules of the engine. A module registers in its `onModuleInit`; `WorkflowModule`
 * then checks, before the application takes a request, that every record type declared to run on
 * the engine has exactly one registration.
 */
export class WorkflowRegistry implements ModuleRegistry, AssigneeResolver {
  private readonly registrations = new Map<string, WorkflowRegistration>();
  private sealed = false;

  constructor(
    private readonly declared: readonly string[],
    /** A switched-off module is not loaded, so it cannot register (module-switch design). */
    private readonly isEnabled: (recordType: string) => boolean,
  ) {}

  register(registration: WorkflowRegistration): void {
    const { recordType } = registration;
    if (this.sealed) {
      throw new WorkflowUsageError(`"${recordType}" was registered after start-up.`);
    }
    if (!this.declared.includes(recordType)) {
      throw new WorkflowUsageError(
        `"${recordType}" is not declared in WORKFLOW_ENGINE_RECORD_TYPES.`,
      );
    }
    if (this.registrations.has(recordType)) {
      throw new WorkflowUsageError(`"${recordType}" was registered twice.`);
    }
    this.registrations.set(recordType, registration);
  }

  /** True for a key a registered module runs. */
  runs(templateKey: string): boolean {
    return [...this.registrations.values()].some((registration) =>
      registration.templateKeys.includes(templateKey),
    );
  }

  /** What the module that runs this key asks of it; undefined for a key nobody registered. */
  templateContract(templateKey: string): TemplateContract | undefined {
    return [...this.registrations.values()]
      .flatMap((registration) => registration.templates ?? [])
      .find((contract) => contract.templateKey === templateKey);
  }

  /** The declared record types whose module is switched off: the engine refuses them. */
  switchedOffRecordTypes(): readonly string[] {
    return this.declared.filter((recordType) => !this.isEnabled(recordType));
  }

  get isEmpty(): boolean {
    return this.registrations.size === 0;
  }

  assertComplete(): void {
    const missing = this.declared.filter(
      (recordType) => this.isEnabled(recordType) && !this.registrations.has(recordType),
    );
    if (missing.length > 0) {
      throw new WorkflowUsageError(
        `No module registered for the record types: ${missing.join(', ')}.`,
      );
    }
    this.sealed = true;
  }

  forRecordType(recordType: string): WorkflowModulePort {
    return this.registrationOf(recordType).module;
  }

  async resolve(
    tx: TenantTransaction,
    step: StepDefinition,
    context: AssigneeContext,
  ): Promise<readonly Candidate[]> {
    return this.registrationOf(context.recordType).resolver.resolve(tx, step, context);
  }

  async organisationOf(
    tx: TenantTransaction,
    step: StepDefinition,
    context: AssigneeContext,
  ): Promise<string | null> {
    const { resolver } = this.registrationOf(context.recordType);
    return (await resolver.organisationOf?.(tx, step, context)) ?? null;
  }

  private registrationOf(recordType: string): WorkflowRegistration {
    if (!this.isEnabled(recordType)) {
      throw new ModuleDisabledError();
    }
    const registration = this.registrations.get(recordType);
    if (registration === undefined) {
      throw new WorkflowPortMissingError(`module for the record type "${recordType}"`);
    }
    return registration;
  }
}
