import { z } from 'zod';
import { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT } from './reference.js';

/** How every list of a company's own papers is paged. Not part of the package's surface. */
export const paging = {
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).default(DEFAULT_PAGE_LIMIT),
  cursor: z.string().min(1).max(300).optional(),
};
export const page = z.object({ limit: z.int(), nextCursor: z.string().nullable() });
