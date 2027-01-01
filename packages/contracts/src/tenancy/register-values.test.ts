import { COMPANY_ROLE_IDS } from '@pm/policy';
import { expect, it } from 'vitest';
import { COMPANY_ROLE_KEYS } from './register-values.js';

it('lists the company roles of the policy, in its order', () => {
  expect(COMPANY_ROLE_KEYS).toEqual(COMPANY_ROLE_IDS);
});
