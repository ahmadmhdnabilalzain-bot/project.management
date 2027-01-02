/**
 * What tells a bond from a policy on screen: where each lives, and the words of its own facts. The
 * pages are written once over these.
 */
import type { BondDetail, PolicyDetail } from '@pm/contracts';
import { BOND_PATH, BONDS_PATH, INSURANCE_PATH, POLICY_PATH } from './paths';

export type Family = 'bonds' | 'insurance';
export type Security = BondDetail | PolicyDetail;

export const FAMILY_PATHS = {
  bonds: { register: BONDS_PATH, record: BOND_PATH },
  insurance: { register: INSURANCE_PATH, record: POLICY_PATH },
} as const;

export const isBond = <T extends object>(item: T): item is Extract<T, { issuerName: string }> =>
  'issuerName' in item;

/** The amounts each family holds, and the field its number is sent in. */
export const VALUE_FIELDS = {
  bonds: { number: 'bondNumber', amounts: ['valueMinor'] },
  insurance: { number: 'policyNumber', amounts: ['limitMinor', 'deductibleMinor', 'premiumMinor'] },
} as const;
export type AmountField = (typeof VALUE_FIELDS)[Family]['amounts'][number];
export type NumberField = (typeof VALUE_FIELDS)[Family]['number'];
export type AnyValue = Partial<Record<AmountField, number> & Record<NumberField, string>> & {
  readonly currency: string;
  readonly rowVersion: number;
};
export type AnyValueInput = Omit<AnyValue, 'rowVersion'>;
