import type { Principal } from '@pm/policy';
import type {
  OWNER_TENDER_KINDS,
  TENDER_KINDS,
  TENDER_STATUSES,
} from '../../platform/database/schema/index.js';

export type TenderKind = (typeof TENDER_KINDS)[number];
export type TenderStatus = (typeof TENDER_STATUSES)[number];

/** Who is asking: a signed-in participant of the project the route names. */
export interface TenderCaller {
  readonly principal: Principal;
  readonly projectId: string;
  readonly participantId: string;
}

export interface Tender {
  readonly id: string;
  readonly projectId: string;
  readonly kind: TenderKind;
  readonly parentContractId: string | null;
  readonly titleEn: string | null;
  readonly titleAr: string | null;
  readonly scopeLabel: string | null;
  readonly status: TenderStatus;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly rowVersion: number;
}

export type OwnerTenderKind = (typeof OWNER_TENDER_KINDS)[number];

export type NewTender = (
  | { readonly kind: 'subcontract'; readonly parentContractId: string }
  | { readonly kind: OwnerTenderKind; readonly employerParticipantId: string }
) & {
  readonly titleEn?: string | undefined;
  readonly titleAr?: string | undefined;
  readonly scopeLabel?: string | undefined;
};

/** `null` clears a field; a tender keeps at least one title. */
export interface TenderChange {
  readonly titleEn?: string | null | undefined;
  readonly titleAr?: string | null | undefined;
  readonly scopeLabel?: string | null | undefined;
}
