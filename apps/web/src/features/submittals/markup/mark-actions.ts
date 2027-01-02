import { moved } from './geometry';
import type { MarkHost } from './host';

/** Changes to the caller's own marks of one file, shared by the sheet, the keys and the list. */
export function markActions(markup: MarkHost, fileId: string) {
  const file = markup.files.get(fileId);
  const marks = file?.draft?.annotations ?? [];
  return {
    remove: (index: number) => {
      file?.store?.change(marks.filter((_, i) => i !== index));
      markup.select(undefined);
    },
    nudge: (index: number, dx: number, dy: number) => {
      file?.store?.change(marks.map((mark, i) => (i === index ? moved(mark, dx, dy) : mark)));
    },
  };
}
