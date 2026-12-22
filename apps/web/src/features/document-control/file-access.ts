import { ApiError } from '../../api/errors';

export const DOWNLOAD_PERMISSION = 'drawing:download';

/** The server saying "not for you" is how the project works, not a failure. */
export const isRefusal = (error: unknown): boolean =>
  error instanceof ApiError && (error.status === 403 || error.status === 404);
