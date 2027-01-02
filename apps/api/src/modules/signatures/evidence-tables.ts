/**
 * The two sets of evidence tables and how to pick one. A record type lives in exactly one: a write
 * takes the set of the record's class, a read asks both, which finds the row wherever it is.
 */
import { prvSignatureDetail, prvWshSignatureDetail } from './signature-detail.schema.js';
import {
  grtSignatureChallenge,
  grtSignatureEvent,
  grtSignatureSupersession,
  grtSignedSubject,
  signatureChallenge,
  signatureEvent,
  signatureSupersession,
  signedSubject,
} from './signature-evidence.schema.js';
import {
  grtSignatureRevocation,
  grtSignatureRevocationRequest,
  signatureRevocation,
  signatureRevocationRequest,
} from './signature-revocation.schema.js';

/** The class of the signed record's own table, which its evidence takes. */
export type RecordClass = 'GRT' | 'WSH';

const GRT_EVIDENCE = {
  challenge: grtSignatureChallenge,
  signedSubject: grtSignedSubject,
  event: grtSignatureEvent,
  supersession: grtSignatureSupersession,
  revocationRequest: grtSignatureRevocationRequest,
  revocation: grtSignatureRevocation,
  detail: prvSignatureDetail,
};

export type EvidenceTables = typeof GRT_EVIDENCE;

export const EVIDENCE: Readonly<Record<RecordClass, EvidenceTables>> = {
  GRT: GRT_EVIDENCE,
  WSH: {
    challenge: signatureChallenge,
    signedSubject,
    event: signatureEvent,
    supersession: signatureSupersession,
    revocationRequest: signatureRevocationRequest,
    revocation: signatureRevocation,
    detail: prvWshSignatureDetail,
  },
};

/** The rows of one question asked of both sets. */
export async function fromBoth<T>(
  ask: (tables: EvidenceTables) => PromiseLike<readonly T[]>,
): Promise<T[]> {
  // One after the other: a transaction has one connection.
  const rows = await ask(EVIDENCE.GRT);
  return [...rows, ...(await ask(EVIDENCE.WSH))];
}

/** The first set that answers, for a lookup by an id that only one of them can hold. */
export async function findInEither<T>(
  ask: (tables: EvidenceTables) => PromiseLike<T | undefined>,
): Promise<{ readonly tables: EvidenceTables; readonly row: T } | undefined> {
  for (const tables of [EVIDENCE.GRT, EVIDENCE.WSH]) {
    const row = await ask(tables);
    if (row !== undefined) return { tables, row };
  }
  return undefined;
}
