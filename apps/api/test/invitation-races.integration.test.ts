import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserInvitationRepository } from '../src/modules/tenancy/repositories/user-invitation.repository.js';
import { UserRepository } from '../src/modules/tenancy/repositories/user.repository.js';
import { contextA, invitationScenarios, UNIFORM_REFUSAL } from './support/invitations.js';
import { createGate, settlesWithin } from './support/races.js';
import { A, startTenancyDatabase, type TenancyDatabase } from './support/tenancy-database.js';

/** Long enough for a statement to reach the lock it has to wait for. */
const BLOCKED_MS = 500;

let fixture: TenancyDatabase;

beforeAll(async () => {
  fixture = await startTenancyDatabase();
});

afterAll(async () => {
  await fixture.stop();
});

const { service, invite } = invitationScenarios(() => fixture, 'race');

/** A service that stops, holding the lock on the user's row, until the gate opens. */
function holdingUserLock() {
  const gate = createGate();
  class HeldUsers extends UserRepository {
    override async lockUserById(...args: Parameters<UserRepository['lockUserById']>) {
      const user = await super.lockUserById(...args);
      await gate.hold();
      return user;
    }
  }
  return { gate, held: service({ users: new HeldUsers() }) };
}

// Two connections each time. Whoever takes the user's row first goes first; the other one waits
// there, holding nothing the first still needs, so neither is ever chosen as a deadlock victim.
describe('an acceptance against another change of the same user', () => {
  it('lets the acceptance finish before a new invitation is issued', async () => {
    const person = await invite();
    const gate = createGate();
    class HeldInvitations extends UserInvitationRepository {
      override async redeem(...args: Parameters<UserInvitationRepository['redeem']>) {
        const redeemed = await super.redeem(...args);
        await gate.hold();
        return redeemed;
      }
    }
    const accepting = service({ invitations: new HeldInvitations() }).acceptInvitation(
      person.signIn,
      person.token,
    );
    await gate.reached;
    const issuing = person.issue();
    expect(await settlesWithin(issuing, BLOCKED_MS)).toBe('blocked');
    gate.release();

    await expect(accepting).resolves.toMatchObject({ id: person.user.id });
    await expect(issuing).rejects.toMatchObject({ rule: 'DUPLICATE' });
  });

  it('refuses the acceptance that waited for a new invitation', async () => {
    const person = await invite();
    const { gate, held } = holdingUserLock();
    const issuing = held.inviteUser(contextA, person.user.id, {
      organisationId: A.organisation,
      address: person.address,
    });
    await gate.reached;
    const accepting = service().acceptInvitation(person.signIn, person.token);
    expect(await settlesWithin(accepting, BLOCKED_MS)).toBe('blocked');
    gate.release();

    await expect(issuing).resolves.toBeDefined();
    await expect(accepting).rejects.toMatchObject({
      ...UNIFORM_REFUSAL,
      refusalReason: 'used_meanwhile',
    });
  });

  it('refuses the acceptance that waited for the removal of the user', async () => {
    const person = await invite();
    const { gate, held } = holdingUserLock();
    const removing = held.removeUser(contextA, person.user.id);
    await gate.reached;
    const accepting = service().acceptInvitation(person.signIn, person.token);
    expect(await settlesWithin(accepting, BLOCKED_MS)).toBe('blocked');
    gate.release();

    await expect(removing).resolves.toBeUndefined();
    await expect(accepting).rejects.toMatchObject({
      ...UNIFORM_REFUSAL,
      refusalReason: 'user_unavailable',
    });
  });
});
