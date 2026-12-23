import type { RfiEntryKind, RfiState } from '@pm/contracts';
import type { rfis } from './rfi.schema.js';

export type RfiRow = Omit<typeof rfis.$inferSelect, 'state' | 'lang'> & {
  readonly state: RfiState;
  readonly lang: 'en' | 'ar';
};

export interface Rfi extends RfiRow {
  readonly locationPath: string | null;
  readonly ownerOrgName: string;
  readonly addressedOrgName: string;
  readonly subcontractorOrgName: string | null;
  readonly toBeSentAgain: boolean;
}

export interface RfiEntry {
  readonly id: string;
  readonly kind: RfiEntryKind;
  readonly body: string;
  readonly lang: 'en' | 'ar';
  readonly orgId: string;
  readonly organisationName: string;
  readonly costImpact: boolean | null;
  readonly timeImpact: boolean | null;
  readonly createdAt: Date;
  readonly filesRecordId: string | null;
}

export interface RfiCaller {
  readonly tenantId: string;
  readonly userId: string;
  readonly orgId: string;
}

/** What the policy is asked about a request. */
export interface RfiAttributes {
  readonly id?: string;
  readonly ownerOrgId: string;
  readonly addressedOrgId: string;
  readonly createdBy?: string | null;
  readonly disciplineCode: string;
  readonly locationPath: string | null;
}

export interface RfiAccess {
  mayView(record: RfiAttributes): boolean;
  mayCreate(record: RfiAttributes): boolean;
  mayEdit(record: RfiAttributes): boolean;
  maySubmit(record: RfiAttributes): boolean;
  mayClose(record: RfiAttributes): boolean;
  mayRespond(record: RfiAttributes): boolean;
  mayReopen(record: RfiAttributes): boolean;
}
