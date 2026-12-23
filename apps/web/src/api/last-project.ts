/** The project that was open last in this tab, so that Home can lead back to it. */
const KEY = 'pm.last-project';

export function rememberProject(projectId: string): void {
  window.sessionStorage.setItem(KEY, projectId);
}

export function lastProject(): string | null {
  return window.sessionStorage.getItem(KEY);
}

export function forgetProject(): void {
  window.sessionStorage.removeItem(KEY);
}
