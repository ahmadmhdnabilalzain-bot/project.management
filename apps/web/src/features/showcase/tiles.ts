/** The tiles of every area, for one reader: found by name, loaded after the page is up. */
import { AREAS, pagesFor } from './areas';
import type { Area } from './define-area';
import type { TileContent, TileDef, TileReader } from './define-tile';
import { viewerFor } from './viewer';

export interface LoadedTile extends TileContent {
  /** `<area>.<id>`. */
  readonly key: string;
  readonly moduleId: Area['moduleId'];
  /** `preview/<area>/<page>`. */
  readonly path: string;
}

const FILES = import.meta.glob<readonly TileDef[]>('./*/tile.ts', { import: 'tiles' });

/** A tile whose page this reader has not is left out: every figure opens its list. */
export async function tilesFor(
  reader: TileReader,
  areas: readonly Area[] = AREAS,
  files: typeof FILES = FILES,
): Promise<readonly LoadedTile[]> {
  const perArea = await Promise.all(
    areas.map(async (area) => {
      const load = files[`./${area.id}/tile.ts`];
      if (!load) return [];
      const pages = new Set(pagesFor(area, reader).map((page) => page.slug));
      const offered = (await load()).filter(
        (tile) => tile.sides.includes(reader.side) && pages.has(tile.page),
      );
      const loaded = await Promise.all(
        offered.map(async (tile) => {
          const content = await tile.load(reader);
          return content
            ? [
                {
                  ...content,
                  key: `${area.id}.${tile.id}`,
                  moduleId: area.moduleId,
                  path: `preview/${area.id}/${tile.page}`,
                },
              ]
            : [];
        }),
      );
      return loaded.flat();
    }),
  );
  return perArea.flat();
}

export async function loadTiles(
  partyType: string,
  companyName: string | undefined,
): Promise<readonly LoadedTile[]> {
  const viewer = viewerFor(partyType, companyName);
  return viewer ? tilesFor(viewer) : [];
}
