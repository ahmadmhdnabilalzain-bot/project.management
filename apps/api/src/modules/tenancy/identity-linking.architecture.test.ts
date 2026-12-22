import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Architecture rules for identity linking (ADR-0005 Amendment 1, ADR-0011): an
 * identity reaches a tenant's login index only when its holder redeems an
 * invitation with a verified token subject.
 */
const SRC = join(import.meta.dirname, '..', '..');
const USER_SERVICE = join('modules', 'tenancy', 'services', 'user.service.ts');

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(path);
    }
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
  });
}

/** Non-test source files (relative to `src`) that contain `text`. */
function filesContaining(text: string): string[] {
  return sourceFiles(SRC)
    .filter((file) => readFileSync(file, 'utf8').includes(text))
    .map((file) => relative(SRC, file))
    .sort();
}

const userServiceSource = readFileSync(join(SRC, USER_SERVICE), 'utf8');

/** Names of the `UserService` methods whose body contains `text` (a method runs to the next 2-space-indented member). */
function methodsContaining(text: string): string[] {
  const members = userServiceSource.split('\n  async ').slice(1);
  return members
    .filter((member) => member.split('\n  /**')[0]?.includes(text) === true)
    .map((member) => member.slice(0, member.indexOf('(')));
}

describe('identity linking', () => {
  it('calls registerIdentity only from the user service, and there only from acceptInvitation', () => {
    expect(filesContaining('.registerIdentity(')).toEqual([USER_SERVICE]);
    expect(methodsContaining('.registerIdentity(')).toEqual(['acceptInvitation']);
  });

  it('calls the repository linkIdentity only from acceptInvitation', () => {
    expect(filesContaining('.linkIdentity(')).toEqual([USER_SERVICE]);
    expect(methodsContaining('this.users.linkIdentity(')).toEqual(['acceptInvitation']);
  });

  it('takes the linked identity from a verified sign-in, never from a parameter', () => {
    expect(userServiceSource).toContain(
      'async acceptInvitation(\n    signIn: VerifiedSignIn,\n    invitationToken: string | InvitationRef,',
    );
    expect(userServiceSource).toContain('this.users.linkIdentity(tx, userId, found.identityId)');
    expect(userServiceSource).toContain('this.users.registerIdentity(tx, found.identityId)');
  });

  it('creates an identity only through the invitation function', () => {
    expect(filesContaining('identity_for_invitation(')).toEqual([
      join('modules', 'tenancy', 'repositories', 'user-invitation.repository.ts'),
    ]);
  });

  it('builds a VerifiedPrincipal only in the auth layer', () => {
    expect(filesContaining('createVerifiedPrincipal(')).toEqual([
      join('platform', 'auth', 'verified-principal.ts'),
    ]);
  });

  it('builds a VerifiedSignIn only in the auth layer, from a verified ID token', () => {
    expect(filesContaining('createVerifiedSignIn(')).toEqual([
      join('modules', 'auth-session', 'services', 'auth-flow.service.ts'),
      join('platform', 'auth', 'verified-sign-in.ts'),
    ]);
  });

  it('exposes no HTTP route that links an identity or takes one from a body', () => {
    const forbidden = ['acceptInvitation', 'linkIdentity', 'registerIdentity', 'identityId'];
    const offenders = sourceFiles(SRC)
      .filter((file) => file.endsWith('.controller.ts'))
      .filter((file) => forbidden.some((word) => readFileSync(file, 'utf8').includes(word)))
      .map((file) => relative(SRC, file));

    expect(offenders).toEqual([]);
  });
});
