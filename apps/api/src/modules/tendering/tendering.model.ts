import type { Principal } from '@pm/policy';
import type {
  OWNER_TENDER_KINDS,
  CONTRACT_FORMS,
  ENVELOPE_MODES,
  EVALUATION_METHODS,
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

/** What a tender asks of its bidders. Percentages and days only: no amount. */
export interface TenderSettings {
  readonly envelopeMode: (typeof ENVELOPE_MODES)[number];
  readonly evaluationMethod: (typeof EVALUATION_METHODS)[number];
  readonly weightTechnicalPct: number | null;
  readonly weightCommercialPct: number | null;
  readonly clarificationDeadline: Date | null;
  readonly bidDeadline: Date | null;
  readonly bidValidityDays: number | null;
  readonly bidSecurityRequired: boolean;
  readonly bidSecurityPct: number | null;
  readonly bidSecurityValidityDays: number | null;
  readonly minBidders: number;
  readonly acknowledgementRequired: boolean;
  readonly contractForm: (typeof CONTRACT_FORMS)[number] | null;
}

export interface Tender extends TenderSettings {
  readonly id: string;
  readonly projectId: string;
  readonly kind: TenderKind;
  readonly parentContractId: string | null;
  readonly titleEn: string | null;
  readonly titleAr: string | null;
  readonly scopeLabel: string | null;
  readonly status: TenderStatus;
  /** Null until issue, and on a subcontract tender. */
  readonly ref: string | null;
  readonly issuedAt: Date | null;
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

type Optional<T> = { readonly [K in keyof T]?: T[K] | undefined };

/** `null` clears a field; a tender keeps at least one title. */
export type TenderChange = Optional<TenderSettings> & {
  readonly titleEn?: string | null | undefined;
  readonly titleAr?: string | null | undefined;
  readonly scopeLabel?: string | null | undefined;
};

/** What issuing writes on the header. */
export interface TenderIssueChange {
  readonly status: 'issued';
  readonly ref: string | null;
  readonly issuedAt: Date;
}
