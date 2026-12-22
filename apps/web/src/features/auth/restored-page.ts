/**
 * The back button can bring a page back exactly as it was, from the browser's memory, without
 * asking anyone: the signed-in screens after signing out. Such a page is loaded again.
 */
export function reloadWhenRestored(target: EventTarget, reload: () => void): void {
  target.addEventListener('pageshow', (event) => {
    if ((event as PageTransitionEvent).persisted) reload();
  });
}
