/**
 * The project that was open last in this tab, so that Home can lead back to it. It is kept with the
 * person who had it open: a session may end without a sign-out, and the next person is not them.
 */
const KEY = 'pm.last-project';

export function rememberProject(identityId: string, projectId: string): void {
  window.sessionStorage.setItem(KEY, `${identityId}:${projectId}`);
}

export function lastProject(identityId: string): string | null {
  const kept = window.sessionStorage.getItem(KEY);
  return kept?.startsWith(`${identityId}:`) ? kept.slice(identityId.length + 1) : null;
}

export function forgetProject(): void {
  window.sessionStorage.removeItem(KEY);
}

/** At sign-in: what another person had open goes. */
export function forgetProjectOfOthers(identityId: string): void {
  if (lastProject(identityId) === null) forgetProject();
}
