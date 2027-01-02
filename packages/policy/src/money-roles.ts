/**
 * Which roles open money (RULINGS 32): an amount of a contract, a claim, a subcontract, a price, a
 * payment, a budget or a wage. Read from the role's own permissions, so that a role which gains one
 * becomes a money role by itself. Who may give such a role is the caller's rule.
 */
import type { Permission } from './generated/catalogue.js';
import { ROLE_GRANTS, type RoleId } from './generated/role-grants.js';

const MONEY_PERMISSIONS: ReadonlySet<Permission> = new Set<Permission>([
  'boq:view',
  'budget:view',
  'contract:view_value',
  'ipc:view_amount',
  'journal:approve',
  'journal:export',
  'journal:review',
  'journal:view',
  'payment:view',
  'payroll:view',
  'rate_buildup:view',
  'subcontract:view',
  'subcontract_payment:view',
  'taxinvoice:view',
  'tender_price:view',
  'vendorinvoice:approve',
  'vendorinvoice:capture',
  'worker:view_wage',
]);

export function isMoneyRole(roleId: RoleId): boolean {
  return ROLE_GRANTS[roleId].permissions.some((permission) => MONEY_PERMISSIONS.has(permission));
}
