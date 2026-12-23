import { hkdfSync } from 'node:crypto';

/** Changing the label retires every draft kept on a device. */
const LABEL = 'pm.device-draft.v1';

export interface DraftOwner {
  readonly tenantId: string;
  readonly userId: string;
  readonly organisationId: string;
}

/**
 * The key of one person in one company, derived from a key the API already holds (RULINGS section
 * 28). It tells nothing about that key, nor about another person's.
 */
export function deriveDraftKey(installationKey: string, owner: DraftOwner): Buffer {
  const info = `${LABEL}:${owner.tenantId}:${owner.userId}:${owner.organisationId}`;
  return Buffer.from(hkdfSync('sha256', installationKey, '', info, 32));
}
