import type { Jurisdiction } from '../jurisdiction.js';
import type { RuleRegistry } from '../registry.js';
import { parseAuthorityKey } from './key-families.js';
import { requirementEntrySchema } from './requirement-entry.js';
import type { RuleRequirement } from './derive-requirements.js';

/** Thrown when a rule that the registry returned is not a valid requirement entry. */
export class RequirementRuleError extends Error {
  readonly code = 'AUTHORITY_REQUIREMENT_RULE_INVALID';

  constructor(
    readonly key: string,
    message: string,
    options?: { readonly cause?: unknown },
  ) {
    super(`Rule "${key}": ${message}`, options);
    this.name = 'RequirementRuleError';
  }
}

/**
 * Reads every `authority.requirement.*` rule in force for a jurisdiction and day, validated, with
 * the pack pin each came from. In a production context the registry refuses an unverified pack
 * (`RULE_PACK_UNVERIFIED`), so a demo pack can never reach a real project.
 */
export function loadRuleRequirements(
  registry: RuleRegistry,
  query: { readonly jurisdiction: Jurisdiction; readonly at: string },
): readonly RuleRequirement[] {
  return registry.list('authority.requirement', query).map((rule) => {
    const key = parseAuthorityKey(rule.key);
    if (!key.ok || key.family !== 'requirement' || key.slug === null) {
      throw new RequirementRuleError(rule.key, 'is not an authority.requirement key.');
    }
    if (rule.value.type !== 'parameters') {
      throw new RequirementRuleError(rule.key, 'must have value type "parameters".');
    }
    const parsed = requirementEntrySchema.safeParse(rule.value.value);
    if (!parsed.success) {
      throw new RequirementRuleError(rule.key, 'does not match the requirement entry shape.', {
        cause: parsed.error,
      });
    }
    return {
      slug: key.slug,
      entry: parsed.data,
      pin: {
        packId: rule.pack.pack_id,
        packVersion: rule.pack.version,
        packContentHash: rule.pack.content_hash,
      },
      source: {
        title: rule.source.title,
        url: rule.source.url,
        verified: rule.source.verified,
      },
    };
  });
}
