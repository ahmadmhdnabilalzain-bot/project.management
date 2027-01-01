import type { ContractListItem } from '@pm/contracts';
import { isNarrowed, type RegisterView } from './register-view';

export interface RegisterRow {
  readonly contract: ContractListItem;
  /** How many contracts stand above it in the tree shown; 0 in a filtered list. */
  readonly depth: number;
}

const byReference = (a: ContractListItem, b: ContractListItem) =>
  a.reference.localeCompare(b.reference, 'en', { numeric: true });

function matches(contract: ContractListItem, { q, kind, company }: RegisterView): boolean {
  if (kind !== undefined && contract.kind !== kind) return false;
  if (company !== undefined && !contract.parties.some((party) => party.participantId === company)) {
    return false;
  }
  if (q === undefined) return true;
  const wanted = q.toLocaleLowerCase();
  return [
    contract.reference,
    contract.title,
    ...contract.parties.flatMap((party) => [party.organisationName, party.organisationNameAr]),
  ].some((text) => text?.toLocaleLowerCase().includes(wanted));
}

/** Each contract under its parent. A filtered register is a flat list of what matches. */
export function registerRows(
  contracts: readonly ContractListItem[],
  view: RegisterView,
): readonly RegisterRow[] {
  const sorted = [...contracts].sort(byReference);
  if (isNarrowed(view)) {
    return sorted.filter((one) => matches(one, view)).map((contract) => ({ contract, depth: 0 }));
  }
  const ids = new Set(sorted.map((one) => one.id));
  const under = (parent: string | null, depth: number): RegisterRow[] =>
    sorted
      .filter((one) =>
        parent === null
          ? one.parentContractId === null || !ids.has(one.parentContractId)
          : one.parentContractId === parent,
      )
      .flatMap((contract) => [{ contract, depth }, ...under(contract.id, depth + 1)]);
  return under(null, 0);
}
