/**
 * Who may take a signature back, and what a request to do it does (design 6): a person of the
 * signer's own company, never the signer, and two of them on a financial or contract record.
 * Holding `signature:revoke` on the record is the policy's question and is asked before.
 */

export interface RevocationQuestion {
  readonly signer: { readonly userId: string; readonly organisationId: string };
  readonly caller: { readonly userId: string; readonly organisationId: string };
  readonly revoked: boolean;
  /** How many people this record's signatures need. */
  readonly approvals: 1 | 2;
  /** Who has asked for this signature to be revoked, for the same reason. */
  readonly askedBy: readonly string[];
}

export type RevocationRefusal = 'notOwnCompany' | 'ownSignature' | 'alreadyRevoked';

export type RevocationStep =
  | { readonly kind: 'refused'; readonly refusal: RevocationRefusal }
  /** Record that the caller asks: a second person has to ask for the same. */
  | { readonly kind: 'request' }
  /** The caller has asked already, and nobody else has. */
  | { readonly kind: 'waiting' }
  | {
      readonly kind: 'revoke';
      readonly revokedBy: string;
      readonly secondApproverId: string | null;
    };

const refused = (refusal: RevocationRefusal): RevocationStep => ({ kind: 'refused', refusal });

export function nextRevocationStep(question: RevocationQuestion): RevocationStep {
  const { signer, caller, revoked, approvals, askedBy } = question;
  if (caller.organisationId !== signer.organisationId) return refused('notOwnCompany');
  if (caller.userId === signer.userId) return refused('ownSignature');
  if (revoked) return refused('alreadyRevoked');
  if (approvals === 1) {
    return { kind: 'revoke', revokedBy: caller.userId, secondApproverId: null };
  }
  const other = askedBy.find((userId) => userId !== caller.userId);
  if (other !== undefined) {
    return { kind: 'revoke', revokedBy: other, secondApproverId: caller.userId };
  }
  return askedBy.length > 0 ? { kind: 'waiting' } : { kind: 'request' };
}
