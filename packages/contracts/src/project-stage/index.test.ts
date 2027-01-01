import { PROJECT_STAGES } from '@pm/policy';
import { expect, it } from 'vitest';
import { PROJECT_STAGE_VALUES } from './index.js';

it('lists_the_stages_of_the_policy_package', () => {
  expect(PROJECT_STAGE_VALUES).toEqual(PROJECT_STAGES);
});
