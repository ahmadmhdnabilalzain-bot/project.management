/** A browser holds picked pictures in memory: releasing the address is all there is to do. */
export function discard(uri: string): void {
  if (uri.startsWith('blob:')) URL.revokeObjectURL(uri);
}

export function discardLeftovers(): void {
  // Nothing is written to disk by the app in a browser.
}
