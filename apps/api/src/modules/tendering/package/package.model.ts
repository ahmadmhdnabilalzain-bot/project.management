import type { CRITERION_KINDS } from '../../../platform/database/schema/index.js';

export interface NewCriterion {
  readonly kind: (typeof CRITERION_KINDS)[number];
  readonly labelEn?: string | null | undefined;
  readonly labelAr?: string | null | undefined;
  readonly maxScore: number;
  readonly weightPct: number;
  readonly isPassFail: boolean;
}

export interface Criterion extends NewCriterion {
  readonly id: string;
  readonly labelEn: string | null;
  readonly labelAr: string | null;
}

export interface NewBoqItem {
  readonly itemNo: string;
  readonly section?: string | null | undefined;
  readonly descriptionEn?: string | null | undefined;
  readonly descriptionAr?: string | null | undefined;
  readonly uom: string;
  /** A decimal as text. */
  readonly quantity: string;
  readonly isProvisional: boolean;
  readonly isAlternative: boolean;
}

export interface BoqItem extends NewBoqItem {
  readonly id: string;
  readonly section: string | null;
  readonly descriptionEn: string | null;
  readonly descriptionAr: string | null;
}

export interface DraftDocument {
  readonly drawingRevisionId: string;
}
