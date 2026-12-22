import type { WorkflowRecordClass } from '@pm/contracts';

/**
 * The table family of each record class (ADR-0014 D9, rule R9). The ONLY place table names are
 * chosen; `sql.ts` renders them as identifiers. A new class would add a row here and a migration,
 * and the exhaustive `Record` type makes the compiler list every place that needs it.
 */
export interface TableFamily {
  readonly instance: string;
  readonly step: string;
  readonly decision: string;
  readonly timer: string;
  readonly workItem: string;
}

export const TABLE_FAMILIES: Readonly<Record<WorkflowRecordClass, TableFamily>> = {
  wsh: {
    instance: 'workflow_instance',
    step: 'workflow_step',
    decision: 'workflow_decision',
    timer: 'workflow_timer',
    workItem: 'work_item',
  },
  grt: {
    instance: 'grt_workflow_instance',
    step: 'grt_workflow_step',
    decision: 'grt_workflow_decision',
    timer: 'grt_workflow_timer',
    // A GRT record's items are private to the owner organisation like any other (PRV).
    workItem: 'work_item',
  },
  con: {
    instance: 'con_workflow_instance',
    step: 'con_workflow_step',
    decision: 'con_workflow_decision',
    timer: 'con_workflow_timer',
    workItem: 'con_work_item',
  },
};

/** The class-key columns a child row repeats from its instance (see `instance-tables.ts`). */
export interface ClassKey {
  readonly recordClass: WorkflowRecordClass;
  /** Set for CON only: the contract the record belongs to. */
  readonly contractId: string | null;
}

export function assertClassKey(key: ClassKey): void {
  if ((key.recordClass === 'con') !== (key.contractId !== null)) {
    throw new Error('A contract id belongs to CON instances and only to them.');
  }
}
