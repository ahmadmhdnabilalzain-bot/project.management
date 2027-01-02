/**
 * The web build is for tests only. A browser's scanner fetches its decoder from a public network,
 * so the build leaves scanning out.
 */
export const canScan = false as boolean;

export function Scanner(_: { readonly onRead: (data: string) => void }) {
  return null;
}
