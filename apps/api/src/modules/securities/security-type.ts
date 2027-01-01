/**
 * What the shared service needs to know about a bond and about a policy: its tables, its
 * permissions and how its own columns are read and written. Everything else about the two is one
 * behaviour, in `securities.service.ts`.
 */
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
import type { Permission } from '@pm/policy';
import { asc, eq, getTableColumns } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { bond, insurancePolicy } from './persistence/schema.js';
import { bondValue, insuranceValue } from './persistence/value-schema.js';

export type SecurityTypeName = 'bond' | 'insurance_policy';

/** The columns a bond and a policy share. */
export interface SecurityRow {
  readonly id: string;
  readonly contractId: string;
  readonly expiresOn: string;
  readonly status: string;
  readonly endReason: string | null;
  readonly rowVersion: number;
}

export interface Placement {
  readonly id: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly contractId: string;
}

export interface Authorship {
  readonly recordedByParticipantId: string;
  readonly createdBy: string;
}

export interface ValueAuthorship {
  readonly setByParticipantId: string;
  readonly updatedAt: Date;
}

export interface SecurityChange {
  readonly expiresOn?: string;
  readonly status?: string;
  readonly endReason?: string;
  readonly updatedAt: Date;
}

/** The shared fields of the wire shape, worked out by the service. */
export type SharedFields = Pick<
  Bond,
  'id' | 'contractId' | 'contractReference' | 'expiresOn' | 'status' | 'daysLeft' | 'short'
> & { readonly rowVersion: number };

export interface SecurityType<
  Row extends SecurityRow,
  Input extends { contractId: string },
  Output extends SharedFields,
  ValueInput extends object,
  Value extends ValueInput & { rowVersion: number },
> {
  readonly name: SecurityTypeName;
  readonly view: Permission;
  readonly create: Permission;
  readonly edit: Permission;
  /** Releasing, calling or cancelling. A policy has no permission of its own for it. */
  readonly end: Permission;
  /** The column of a history row or a warning that names this kind of record. */
  readonly subjectColumn: 'bondId' | 'policyId';
  /** The names and terms every party of the contract reads: checked for amounts. */
  readonly sharedText: (input: Input) => Readonly<Record<string, string>>;
  /** The day the contract itself asks the security to last until, when it says one. */
  readonly requiredUntil: (row: Row) => string | null;
  readonly present: (row: Row, shared: SharedFields) => Output;
  readonly list: (tx: TenantTransaction, limit: number) => Promise<readonly Row[]>;
  readonly find: (
    tx: TenantTransaction,
    id: string,
    options?: { readonly lock: true },
  ) => Promise<Row | undefined>;
  readonly insert: (
    tx: TenantTransaction,
    placement: Placement & Authorship,
    input: Input,
  ) => Promise<void>;
  readonly change: (tx: TenantTransaction, id: string, change: SecurityChange) => Promise<void>;
  readonly readValue: (
    tx: TenantTransaction,
    id: string,
    options?: { readonly lock: true },
  ) => Promise<Value | undefined>;
  readonly insertValue: (
    tx: TenantTransaction,
    placement: Placement & ValueAuthorship,
    value: ValueInput,
  ) => Promise<void>;
  readonly changeValue: (
    tx: TenantTransaction,
    id: string,
    value: ValueInput & ValueAuthorship,
  ) => Promise<void>;
}

type BondRow = typeof bond.$inferSelect;
type PolicyRow = typeof insurancePolicy.$inferSelect;

export const BOND: SecurityType<BondRow, CreateBond, Bond, BondValueInput, BondValue> = {
  name: 'bond',
  view: 'bond:view',
  create: 'bond:create',
  edit: 'bond:edit',
  end: 'bond:close',
  subjectColumn: 'bondId',
  sharedText: (input) => ({ issuerName: input.issuerName }),
  requiredUntil: (row) => row.requiredUntil,
  present: (row, shared) => ({
    ...shared,
    kind: row.kind as Bond['kind'],
    issuerName: row.issuerName,
    issuedOn: row.issuedOn,
    requiredUntil: row.requiredUntil,
  }),
  list: (tx, limit) =>
    tx
      .select(getTableColumns(bond))
      .from(bond)
      .orderBy(asc(bond.expiresOn), asc(bond.id))
      .limit(limit),
  find: async (tx, id, options) => {
    const query = tx.select().from(bond).where(eq(bond.id, id));
    const [row] = await (options?.lock ? query.for('update') : query);
    return row;
  },
  insert: async (tx, placement, input) => {
    await tx.insert(bond).values({
      ...placement,
      kind: input.kind,
      issuerName: input.issuerName,
      issuedOn: input.issuedOn,
      expiresOn: input.expiresOn,
      requiredUntil: input.requiredUntil ?? null,
    });
  },
  change: async (tx, id, change) => {
    await tx.update(bond).set(change).where(eq(bond.id, id));
  },
  readValue: async (tx, id, options) => {
    const query = tx.select().from(bondValue).where(eq(bondValue.bondId, id));
    const [row] = await (options?.lock ? query.for('update') : query);
    return row === undefined
      ? undefined
      : {
          currency: row.currency,
          valueMinor: Number(row.valueMinor),
          bondNumber: row.bondNumber,
          rowVersion: row.rowVersion,
        };
  },
  insertValue: async (tx, { id, ...placement }, value) => {
    await tx.insert(bondValue).values({
      ...placement,
      bondId: id,
      currency: value.currency,
      valueMinor: BigInt(value.valueMinor),
      bondNumber: value.bondNumber,
    });
  },
  changeValue: async (tx, id, value) => {
    await tx
      .update(bondValue)
      .set({ ...value, valueMinor: BigInt(value.valueMinor) })
      .where(eq(bondValue.bondId, id));
  },
};

export const POLICY: SecurityType<
  PolicyRow,
  CreatePolicy,
  InsurancePolicy,
  PolicyValueInput,
  PolicyValue
> = {
  name: 'insurance_policy',
  view: 'insurance_policy:view',
  create: 'insurance_policy:create',
  edit: 'insurance_policy:edit',
  end: 'insurance_policy:edit',
  subjectColumn: 'policyId',
  sharedText: (input) => ({
    insurerName: input.insurerName,
    insuredParties: input.insuredParties,
  }),
  requiredUntil: () => null,
  present: (row, shared) => ({
    ...shared,
    class: row.class as InsurancePolicy['class'],
    insurerName: row.insurerName,
    insuredParties: row.insuredParties,
    startsOn: row.startsOn,
  }),
  list: (tx, limit) =>
    tx
      .select()
      .from(insurancePolicy)
      .orderBy(asc(insurancePolicy.expiresOn), asc(insurancePolicy.id))
      .limit(limit),
  find: async (tx, id, options) => {
    const query = tx.select().from(insurancePolicy).where(eq(insurancePolicy.id, id));
    const [row] = await (options?.lock ? query.for('update') : query);
    return row;
  },
  insert: async (tx, placement, input) => {
    await tx.insert(insurancePolicy).values({
      ...placement,
      class: input.class,
      insurerName: input.insurerName,
      insuredParties: input.insuredParties,
      startsOn: input.startsOn,
      expiresOn: input.expiresOn,
    });
  },
  change: async (tx, id, change) => {
    await tx.update(insurancePolicy).set(change).where(eq(insurancePolicy.id, id));
  },
  readValue: async (tx, id, options) => {
    const query = tx.select().from(insuranceValue).where(eq(insuranceValue.policyId, id));
    const [row] = await (options?.lock ? query.for('update') : query);
    return row === undefined
      ? undefined
      : {
          currency: row.currency,
          policyNumber: row.policyNumber,
          limitMinor: Number(row.limitMinor),
          deductibleMinor: Number(row.deductibleMinor),
          premiumMinor: Number(row.premiumMinor),
          rowVersion: row.rowVersion,
        };
  },
  insertValue: async (tx, { id, ...placement }, value) => {
    await tx.insert(insuranceValue).values({
      ...placement,
      policyId: id,
      currency: value.currency,
      policyNumber: value.policyNumber,
      limitMinor: BigInt(value.limitMinor),
      deductibleMinor: BigInt(value.deductibleMinor),
      premiumMinor: BigInt(value.premiumMinor),
    });
  },
  changeValue: async (tx, id, value) => {
    await tx
      .update(insuranceValue)
      .set({
        ...value,
        limitMinor: BigInt(value.limitMinor),
        deductibleMinor: BigInt(value.deductibleMinor),
        premiumMinor: BigInt(value.premiumMinor),
      })
      .where(eq(insuranceValue.policyId, id));
  },
};
