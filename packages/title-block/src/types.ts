/**
 * A rectangle on a page as the reader sees it, from the top left, in fractions of the page's width
 * and height, so that it can be drawn over the sheet at any zoom.
 */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** One piece of text of a page. */
export interface TextPiece {
  readonly text: string;
  readonly box: Box;
}

/** The text of one page. `aspect` is width over height, to compare distances across and down. */
export interface PageText {
  readonly aspect: number;
  readonly pieces: readonly TextPiece[];
}

export const FIELDS = ['number', 'title', 'revision', 'scale', 'date'] as const;
export type Field = (typeof FIELDS)[number];

/** Why a value is not certain; the screen has words for each. */
export type Doubt =
  | 'no_label'
  | 'several_values'
  | 'outside_title_block'
  | 'revision_table_differs'
  | 'ambiguous_date';

export interface Proposal {
  /** As written on the sheet; a date also as `isoDate`. */
  readonly value: string;
  readonly box: Box;
  readonly certainty: 'certain' | 'doubtful';
  readonly doubts: readonly Doubt[];
  /** `yyyy-mm-dd`, for the date only. */
  readonly isoDate?: string;
}

export type Proposals = Partial<Record<Field, Proposal>>;

export type NotRead = 'no_text' | 'too_much_text' | 'out_of_time' | 'page_limit' | 'unreadable';

export type PageResult =
  | { readonly page: number; readonly fields: Proposals }
  | { readonly page: number; readonly notRead: NotRead };
