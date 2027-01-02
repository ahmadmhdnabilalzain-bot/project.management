import { ApiError } from '../../api/errors';

/** Refused, not broken: a role or a company may read a part of the page and not the rest. */
export const isRefusal = (error: unknown): boolean =>
  error instanceof ApiError && (error.status === 403 || error.status === 404);
