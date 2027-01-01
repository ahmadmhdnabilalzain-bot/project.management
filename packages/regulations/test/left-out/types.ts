/** A block that stands in a section of rules and is in no entry. */
export interface LeftOutLines {
  readonly file: string;
  /** The first words of the block. */
  readonly startsWith: string;
  readonly lines: number;
  readonly why: string;
}
