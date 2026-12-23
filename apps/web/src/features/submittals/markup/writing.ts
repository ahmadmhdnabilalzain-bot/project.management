import type { CommentAnchor, ReviewComment } from '@pm/contracts';

/** A note being typed on the sheet: the words of a text mark, or a comment. */
export type NewWriting =
  | {
      readonly kind: 'text';
      readonly fileId: string;
      readonly page: number;
      readonly rect: readonly [number, number, number, number];
      /** The page's width over its height, to make the box hold its words. */
      readonly aspect: number;
      /** The mark being rewritten; absent for a new one. */
      readonly index?: number;
      /** The words the mark held when it was opened. */
      readonly was?: string;
      readonly value: string;
    }
  | {
      readonly kind: 'comment';
      readonly anchor: CommentAnchor;
      readonly comment?: ReviewComment;
      /** The last try to send it: the same words go again under the same key. */
      readonly attempt?: { readonly key: string; readonly body: string };
      readonly value: string;
    };

/** `id` tells one opened note from the next, so an answer closes only its own. */
export type Writing = NewWriting & { readonly id: number };
