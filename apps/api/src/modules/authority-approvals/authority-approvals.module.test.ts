import 'reflect-metadata';
import type { RuleRegistry } from '@pm/rules';
import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../../config/index.js';
import { AUTHORITY_RULE_REGISTRY, AuthorityApprovalsModule } from './authority-approvals.module.js';

interface RegistryProvider {
  readonly provide: symbol;
  readonly useFactory: (config: Pick<AppConfig, 'deploymentProfile'>) => RuleRegistry;
}

/** The registry exactly as the module wires it, for one deployment profile. */
function registryFor(deploymentProfile: AppConfig['deploymentProfile']): RuleRegistry {
  const providers = Reflect.getMetadata('providers', AuthorityApprovalsModule) as unknown[];
  const provider = providers.find(
    (candidate): candidate is RegistryProvider =>
      typeof candidate === 'object' &&
      candidate !== null &&
      'provide' in candidate &&
      candidate.provide === AUTHORITY_RULE_REGISTRY,
  );
  if (provider === undefined) throw new Error('the module provides no rule registry');
  return provider.useFactory({ deploymentProfile });
}

const dubai = {
  jurisdiction: { level: 'emirate', emirate: 'dubai' },
  at: '2026-12-07',
} as const;

describe('AuthorityApprovalsModule rule registry', () => {
  it('loads_no_rule_pack_in_the_production_profile', () => {
    expect(registryFor('production').list('authority.requirement', dubai)).toEqual([]);
  });

  it('loads_the_demo_pack_outside_production', () => {
    expect(registryFor('demo').list('authority.requirement', dubai).length).toBeGreaterThan(0);
  });
});
