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
 * company may see it. All rounds, not only the current one: a signature of an earlier round stays
 * checkable after the record was returned or recalled and sent again.
 */
export async function signingStepsOf(
  tx: TenantTransaction,
  record: { readonly type: string; readonly id: string },
): Promise<ReadonlyMap<string, SigningStep>> {
  const found = new Map<string, SigningStep>();
  const levelsOf = new Map<string, ReadonlyMap<string, AcrLevel | undefined>>();
  for (const link of await instances.listByRecord(tx, record.type, record.id)) {
    const ref = await instances.findById(tx, link.id);
    if (ref === null) continue;
    for (const { step, templateKey, templateVersion } of await instances.listSteps(tx, ref)) {
      const version = `${templateKey}@${String(templateVersion)}`;
      let levels = levelsOf.get(version);
      if (levels === undefined) {
        const template = await templates.load(tx, templateKey, templateVersion);
        levels = new Map(
          flattenSteps(template.definition).map((flat) => [
            flat.step.key,
            flat.step.signatureMinAcr,
          ]),
        );
        levelsOf.set(version, levels);
      }
      found.set(step.id, {
        instanceId: ref.id,
        cycle: step.cycle,
        minimumAcr: levels.get(step.key),
      });
    }
  }
  return found;
}
