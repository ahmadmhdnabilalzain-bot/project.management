/** The steps of a record's approval, as a signature of one names them. */
import type { AcrLevel } from '../../../platform/authz/step-up.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { flattenSteps } from './domain/definition.js';
import { InstanceRepository } from './persistence/instance-repository.js';
import { TemplateRepository } from './persistence/template-repository.js';

export interface SigningStep {
  readonly instanceId: string;
  readonly cycle: number;
  /** The level its template names; undefined leaves it to the signing service. */
  readonly minimumAcr: AcrLevel | undefined;
}

const instances = new InstanceRepository();
const templates = new TemplateRepository();

/**
 * Every step of every approval the record has been through, by step id, as far as the caller's
 * company may see it. All of them, not only the latest: a signature of an earlier round stays
 * checkable after the record was recalled and sent again.
 */
export async function signingStepsOf(
  tx: TenantTransaction,
  record: { readonly type: string; readonly id: string },
): Promise<ReadonlyMap<string, SigningStep>> {
  const found = new Map<string, SigningStep>();
  for (const link of await instances.listByRecord(tx, record.type, record.id)) {
    const ref = await instances.findById(tx, link.id);
    if (ref === null) continue;
    const { state } = await instances.load(tx, ref);
    const template = await templates.load(tx, state.templateKey, state.templateVersion);
    const levels = new Map(
      flattenSteps(template.definition).map(({ step }) => [step.key, step.signatureMinAcr]),
    );
    for (const step of state.steps) {
      found.set(step.id, {
        instanceId: state.id,
        cycle: step.cycle,
        minimumAcr: levels.get(step.key),
      });
    }
  }
  return found;
}
