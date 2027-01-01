/**
 * Who certifies the taking over (design section 5.3). It follows from the main contract's form and
 * roles and is never chosen by the requester. The consultant recommends whatever the form is.
 */
import type { ContractForm, TocIssuerKind } from '@pm/contracts';

export interface IssuerParties {
  /** The developer of the project, used while no contract form is recorded. */
  readonly developer: string | null;
  /** The employer and the engineer named on the main contract. */
  readonly employer: string | null;
  readonly engineer: string | null;
}

export interface Issuer {
  readonly kind: TocIssuerKind;
  readonly participantId: string;
}

const engineer = ({ engineer: id }: IssuerParties): Issuer | null =>
  id === null ? null : { kind: 'engineer', participantId: id };

const employer = (parties: IssuerParties): Issuer | null => {
  const id = parties.employer ?? parties.developer;
  return id === null ? null : { kind: 'employer', participantId: id };
};

const RULES: Readonly<Record<ContractForm, (parties: IssuerParties) => Issuer | null>> = {
  fidic_red: engineer,
  fidic_yellow: engineer,
  // No Engineer under the Silver Book: a named one is not used.
  fidic_silver_epc: employer,
  bespoke: (parties) => engineer(parties) ?? employer(parties),
};

export function resolveIssuer(form: ContractForm | null, parties: IssuerParties): Issuer | null {
  return form === null ? employer(parties) : RULES[form](parties);
}
