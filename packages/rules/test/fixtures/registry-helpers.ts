import { federal } from '../../src/jurisdiction.js';
import { createRuleRegistry, type RegistryContext, type RuleRegistry } from '../../src/registry.js';
import { dubaiSummer, exampleZoneJuly, federal2026, federal2027 } from './builders.js';

export const MULTIPLIER = 'example.overtime.multiplier';
export const BREAK = 'example.break.window';

export function registryOf(
  packs: readonly unknown[],
  context: RegistryContext = 'non_production',
): RuleRegistry {
  return createRuleRegistry({ packs, context });
}

export const allPacks = () => [federal2026(), federal2027(), dubaiSummer(), exampleZoneJuly()];
export const valueOf = (registry: RuleRegistry, key: string, at: string, jurisdiction = federal) =>
  registry.resolve(key, { jurisdiction, at }).value;
