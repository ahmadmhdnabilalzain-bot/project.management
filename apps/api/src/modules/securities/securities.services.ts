/** The two uses of the one service, as classes so that each can be injected. */
import type {
  Bond,
  BondValue,
  BondValueInput,
  CreateBond,
  CreatePolicy,
  InsurancePolicy,
  PolicyValue,
  PolicyValueInput,
} from '@pm/contracts';
import { SecurityService, type SecurityDependencies } from './securities.service.js';
import { BOND, POLICY } from './security-type.js';
import type { bond, insurancePolicy } from './persistence/schema.js';

export class BondService extends SecurityService<
  typeof bond.$inferSelect,
  CreateBond,
  Bond,
  BondValueInput,
  BondValue
> {
  constructor(deps: SecurityDependencies) {
    super(BOND, deps);
  }
}

export class PolicyService extends SecurityService<
  typeof insurancePolicy.$inferSelect,
  CreatePolicy,
  InsurancePolicy,
  PolicyValueInput,
  PolicyValue
> {
  constructor(deps: SecurityDependencies) {
    super(POLICY, deps);
  }
}
