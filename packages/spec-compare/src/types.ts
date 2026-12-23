/** A text in both languages of the product. */
export interface Localised {
  readonly en: string;
  readonly ar: string;
}

interface Clause {
  /** Clause number in the specification section, unique within one system. */
  readonly clause: string;
  readonly text: Localised;
  readonly mandatory: boolean;
}

export type Requirement = Clause &
  (
    | {
        readonly kind: 'at_least' | 'at_most' | 'equal';
        readonly value: number;
        readonly unit: string;
      }
    | {
        readonly kind: 'between';
        readonly min: number;
        readonly max: number;
        readonly unit: string;
      }
    | { readonly kind: 'one_of'; readonly options: readonly string[] }
    | { readonly kind: 'yes_no'; readonly expected: boolean }
    | {
        readonly kind: 'standard';
        readonly standards: readonly string[];
        readonly match: 'all' | 'any';
      }
    | { readonly kind: 'judged' }
  );

export interface VendorList {
  readonly makers: readonly string[];
  /** Whether a maker that is not listed may be proposed as equal. */
  readonly orEqual: boolean;
}

export interface Specification {
  readonly requirements: readonly Requirement[];
  readonly vendorList: VendorList;
}

/** What the submittal says about one clause. At most one of the value fields is expected. */
export interface OfferedValue {
  readonly number?: number;
  readonly unit?: string;
  readonly text?: string;
  readonly yes?: boolean;
  readonly standards?: readonly string[];
  /** Page of the data sheet that shows the value. */
  readonly page?: number;
  /** The contractor claims another standard or product is equivalent. */
  readonly claimsEquivalence?: boolean;
}

export interface Offer {
  readonly maker?: string;
  readonly model?: string;
  readonly origin?: string;
  /** By clause number. */
  readonly values: Readonly<Record<string, OfferedValue>>;
}

export type Verdict = 'complies' | 'better' | 'deviates' | 'missing' | 'judge';

/** Why a person must judge. */
export type JudgeReason =
  | 'text_requirement'
  | 'unit_not_comparable'
  | 'wrong_value_type'
  | 'equivalence_claimed'
  | 'qualified'
  | 'rating_mixed';

export interface ClauseResult {
  readonly requirement: Requirement;
  readonly offered: OfferedValue | undefined;
  readonly verdict: Verdict;
  /** Present only when the verdict is `judge`. */
  readonly reason?: JudgeReason;
}

export type MakerStanding = 'listed' | 'equal_proposed' | 'not_listed' | 'not_stated';

export interface Summary {
  readonly total: number;
  readonly complies: number;
  readonly better: number;
  readonly deviates: number;
  readonly missing: number;
  readonly judge: number;
  /** Mandatory clauses that deviate or are missing. */
  readonly mandatoryOpen: number;
}

export interface Comparison {
  readonly clauses: readonly ClauseResult[];
  readonly maker: MakerStanding;
  readonly summary: Summary;
  /** Clause numbers the offer speaks about that the specification does not have. */
  readonly unrequested: readonly string[];
}
