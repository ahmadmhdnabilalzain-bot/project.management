/** The position of the package list: the reference of the last item of a page. */
import { z } from 'zod';
import type { CursorList } from '../../platform/http/cursor/signed-cursor.js';

export const CLOSEOUT_ITEM_CURSOR: CursorList<{ readonly ref: string }> = {
  name: 'closeout-items',
  sort: 'ref asc',
  position: z.strictObject({ ref: z.string() }),
};
