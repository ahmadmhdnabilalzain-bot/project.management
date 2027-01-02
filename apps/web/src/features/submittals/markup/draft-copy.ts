/** The copy of unsent marks kept in the tab, so that a lost session does not lose them. */
import { markupDocumentSchema } from '@pm/contracts';
import { toDocument } from './draft-marks';
import type { DraftOptions, Saved } from './draft-store';

export function keepCopy(
  storage: DraftOptions['storage'],
  key: string,
  {
    rowVersion,
    layerId,
    annotations,
  }: Omit<Saved, 'layerId'> & { readonly layerId: string | null | undefined },
): void {
  try {
    storage.setItem(
      key,
      JSON.stringify({
        rowVersion,
        ...(layerId !== undefined && { layerId }),
        ...toDocument(annotations),
      }),
    );
  } catch {
    // A full or closed storage loses only the copy for a lost session; the marks are on screen.
  }
}

/** The kept copy. One that cannot be read is thrown away: it can never be put back. */
export function readCopy(
  storage: DraftOptions['storage'],
  key: string,
): (Omit<Saved, 'layerId'> & { readonly layerId?: string | null | undefined }) | undefined {
  const kept = storage.getItem(key);
  if (kept === null) return undefined;
  try {
    const { rowVersion, layerId, ...rest } = JSON.parse(kept) as {
      rowVersion?: unknown;
      layerId?: unknown;
    };
    if (typeof rowVersion !== 'number') throw new TypeError('no version');
    if (layerId !== undefined && layerId !== null && typeof layerId !== 'string') {
      throw new TypeError('no layer');
    }
    const { annotations } = markupDocumentSchema.parse(rest);
    return { rowVersion, layerId, annotations };
  } catch {
    storage.removeItem(key);
    return undefined;
  }
}
