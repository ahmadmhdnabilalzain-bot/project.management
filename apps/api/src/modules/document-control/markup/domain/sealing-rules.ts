import type { MarkupDocument } from '@pm/contracts';

/**
 * What sealing a draft layer writes. An empty layer is a valid draft, but nothing of it is sealed:
 * a sealed layer says the file is marked up (docs/design/markup-and-stamps.md section 3).
 */
export function layerToSeal(draft: MarkupDocument): MarkupDocument | null {
  return draft.annotations.length === 0 ? null : draft;
}
