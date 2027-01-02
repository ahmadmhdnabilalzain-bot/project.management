/**
 * What the submitting company is warned of (docs/design/specified-against-submitted.md section
 * 2.4, step 2). A warning never stops a submit: the contractor may propose what differs.
 */
import type {
  CertificateKind,
  ComparisonResult,
  OfferedCertificate,
  OfferWarning,
  RequirementClause,
} from '@pm/contracts';

export interface WarnedOffer {
  readonly clauses: readonly Pick<RequirementClause, 'clause' | 'mandatory'>[];
  readonly result: Pick<ComparisonResult, 'clauses' | 'maker'>;
  readonly required: readonly { readonly kind: CertificateKind }[];
  readonly offered: readonly Pick<OfferedCertificate, 'kind' | 'expiresOn'>[];
  /** The civil date the certificates are judged on: today for a draft, else the day it was sent. */
  readonly asOf: string;
}

function certificateWarning(kind: CertificateKind, { offered, asOf }: WarnedOffer): OfferWarning[] {
  const held = offered.filter((row) => row.kind === kind);
  if (held.length === 0) return [{ kind: 'certificate_missing', certificate: kind }];
  const holds = held.some((row) => row.expiresOn === null || row.expiresOn >= asOf);
  return holds ? [] : [{ kind: 'certificate_expired', certificate: kind }];
}

export function offerWarnings(offer: WarnedOffer): OfferWarning[] {
  const mandatory = new Set(offer.clauses.filter((row) => row.mandatory).map((row) => row.clause));
  const missing: OfferWarning[] = offer.result.clauses
    .filter((row) => row.verdict === 'missing' && mandatory.has(row.clause))
    .map((row) => ({ kind: 'mandatory_missing', clause: row.clause }));
  const maker: OfferWarning[] =
    offer.result.maker === 'listed' ? [] : [{ kind: 'maker_not_listed' }];
  const required = [...new Set(offer.required.map((row) => row.kind))];
  return [...missing, ...maker, ...required.flatMap((kind) => certificateWarning(kind, offer))];
}
