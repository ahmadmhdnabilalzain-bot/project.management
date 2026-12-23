/** The rows a company that holds workers works from. */
import { documentState, type DocumentState } from './model';
import type { Facts, RegisterWorker } from './views';
import type { PersonDocumentRow } from './person';

/** The data's document keys, in the order a person's page lists them. */
export const WORKER_DOCUMENTS: Readonly<Record<string, string>> = {
  eid: 'P-EID',
  passport: 'P-PASSPORT',
  visa: 'P-RESVISA',
  permit: 'P-WORKPERMIT',
  medical: 'P-MEDFIT',
  insurance: 'P-HEALTHINS',
  induction_valid: 'P-INDUCTION',
  certificate: 'C-TRADE',
  height: 'C-HEIGHT',
  access: 'P-ACCESS',
};

export function documentType(facts: Facts, worker: RegisterWorker, key: string): string {
  if (key !== 'certificate') return WORKER_DOCUMENTS[key] ?? key;
  const certificate = facts.trades.find((trade) => trade.name === worker.trade)?.certificate;
  return certificate && certificate !== 'none' ? certificate : 'C-TRADE';
}

export function documentsOf(facts: Facts, worker: RegisterWorker): PersonDocumentRow[] {
  return Object.keys(WORKER_DOCUMENTS).flatMap((key) => {
    const day = worker.documents[key];
    const type = documentType(facts, worker, key);
    const number = `999-${type.replace(/^[PC]-/, '')}-${worker.id.replace('wrk-', '')}`;
    return day === undefined ? [] : [{ type, number, day }];
  });
}

export const stateOf = (worker: RegisterWorker): DocumentState =>
  documentState(Math.min(...Object.values(worker.documents)));
