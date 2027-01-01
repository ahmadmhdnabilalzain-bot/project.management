import { BUILDER_KINDS, type BuilderKind } from './model';

/** The kinds that have a name on screen; another is shown as it is stored. */
export const kindOf = (value: string): BuilderKind | null =>
  BUILDER_KINDS.find((kind) => kind === value) ?? null;
