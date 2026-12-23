import { type Permission, ROLE_GRANTS } from '@pm/policy';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ParticipationRepository } from '../auth-session/index.js';
import type { SignerDescription, SignerDirectory } from './ports.js';

const grants = (roleKey: string, permission: Permission): boolean =>
  Object.hasOwn(ROLE_GRANTS, roleKey) &&
  (ROLE_GRANTS[roleKey as keyof typeof ROLE_GRANTS].permissions as readonly string[]).includes(
    permission,
  );

/**
 * The signer as the statement names them: the login the identity provider vouched for, the role of
 * their seat that grants what they are doing, and their name, which is stored sealed only.
 */
export class ParticipantSigners implements SignerDirectory {
  constructor(private readonly people: Pick<ParticipationRepository, 'findSeat' | 'findProfile'>) {}

  async describe(
    tx: TenantTransaction,
    signer: Parameters<SignerDirectory['describe']>[1],
  ): Promise<SignerDescription> {
    const { tenantId, userId, projectId, permission, identity } = signer;
    const profile = await this.people.findProfile(tx, userId);
    const seat = await this.people.findSeat(tx, tenantId, userId, projectId);
    const roles = (seat?.roles ?? []).map((role) => role.roleKey).sort();
    const roleKey = roles.find((key) => grants(key, permission)) ?? roles[0];
    // The policy has just allowed this person on this project, so both are there.
    if (profile === null || roleKey === undefined) {
      throw new Error(`User ${userId} has no seat to sign from on project ${projectId}.`);
    }
    return {
      idpIssuer: identity.issuer,
      idpSub: identity.subject,
      roleKey,
      name: { nameEn: profile.displayName, nameAr: null, jobTitle: null },
    };
  }
}
