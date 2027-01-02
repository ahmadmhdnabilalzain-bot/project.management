import { describe, expect, it } from 'vitest';
import { DEPLOYMENT_PROFILES } from '../../config/index.js';
import { createStub } from '../../../test/support/create-stub.js';
import type { AppConfig } from '../../config/index.js';
import { simulatorSealingKey } from './allowed.js';

const attendance = createStub<AppConfig['attendance']>({
  sealingKey: { id: 'k1', material: 'x' },
});

describe('where the simulator may start (AM-15)', () => {
  it('is the demo profile only', () => {
    const allowed = DEPLOYMENT_PROFILES.filter(
      (deploymentProfile) => simulatorSealingKey({ deploymentProfile, attendance }) !== null,
    );

    expect(allowed).toEqual(['demo']);
  });
});
