import type { CorrespondenceKind, CorrespondenceState } from '@pm/contracts';
import type { correspondence } from './correspondence.schema.js';

export type CorrespondenceRow = Omit<
  typeof correspondence.$inferSelect,
  'state' | 'lang' | 'kind'
> & {
  readonly kind: CorrespondenceKind;
  readonly state: CorrespondenceState;
  readonly lang: 'en' | 'ar';
};

export interface NamedCompany {
  readonly organisationId: string;
  readonly name: string;
}

export interface Correspondence extends CorrespondenceRow {
  readonly locationPath: string | null;
  readonly ownerOrgName: string;
  readonly addressedOrgName: string;
  readonly acknowledgedByName: string | null;
  readonly copyTo: readonly NamedCompany[];
}

/** A record of the same thread, as far as the reader's company holds it. */
export interface LinkedCorrespondence {
  readonly id: string;
  readonly kind: CorrespondenceKind;
  readonly reference: string | null;
  readonly subject: string;
  readonly state: CorrespondenceState;
  readonly fromOrganisationName: string;
}

export interface CorrespondenceThread {
  readonly record: Correspondence;
  readonly repliesTo: LinkedCorrespondence | null;
  readonly replies: readonly LinkedCorrespondence[];
}

export interface CorrespondenceCaller {
  readonly tenantId: string;
  readonly userId: string;
  readonly orgId: string;
}

/** What the policy is asked about a record. */
export interface CorrespondenceAttributes {
  readonly id?: string;
  readonly ownerOrgId: string;
  readonly addressedOrgId: string;
  readonly createdBy?: string | null;
  readonly disciplineCode: string | null;
  readonly locationPath: string | null;
}

export interface CorrespondenceAccess {
  readonly orgId: string;
  mayView(record: CorrespondenceAttributes): boolean;
  mayCreate(record: CorrespondenceAttributes): boolean;
  mayEdit(record: CorrespondenceAttributes): boolean;
  maySend(record: CorrespondenceAttributes): boolean;
  mayAcknowledge(record: CorrespondenceAttributes): boolean;
  mayReply(record: CorrespondenceAttributes): boolean;
}

/** One record, and who acts on it. */
export interface CorrespondenceTarget {
  readonly caller: CorrespondenceCaller;
  readonly projectId: string;
  readonly access: CorrespondenceAccess;
  readonly id: string;
}
