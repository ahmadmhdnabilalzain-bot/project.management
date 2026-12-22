import { ApiError } from '../../api/errors';

export const DOWNLOAD_PERMISSION = 'drawing:download';

/** The server saying "not for you" is how the project works, not a failure. */
export const isRefusal = (error: unknown): boolean =>
  error instanceof ApiError && (error.status === 403 || error.status === 404);

/**
 * What to say when a revision's file is refused. A superseded revision is shown only as its marked
 * copy, so there the likely reason is that no marked copy exists.
 */
export const refusalKey = (revision: { readonly container: string }) =>
  revision.container === 'archived' ? 'viewer.noMarkedCopy' : 'drawing.downloadRefused';

/**
 * Saves the file behind a signed link without going to its address: the link answers as an
 * attachment, so it enters neither the history nor a referrer.
 */
export function saveFile({ url, filename }: { readonly url: string; readonly filename: string }) {
  const link = document.createElement('a');
  link.href = url;
  link.rel = 'noreferrer';
  link.download = filename;
  link.click();
}
