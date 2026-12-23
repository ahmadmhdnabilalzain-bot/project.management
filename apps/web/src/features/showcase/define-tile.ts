/**
 * What an area says of itself on the project's front page: a title, one or two figures, one line
 * of who has to act, a tone and the page the figures open. An area's `tile.ts` exports `tiles`;
 * nothing names it, so adding one edits no shared file.
 */
import type { Party, Side } from './party';

export type Text = Readonly<Record<'en' | 'ar', string>>;

export interface TileContent {
  readonly title: Text;
  readonly value: number;
  readonly second?: { readonly value: number; readonly label: Text };
  /** Who has to act, or what comes next. */
  readonly line: Text;
  readonly tone: 'neutral' | 'danger';
}

export interface TileReader extends Party {
  /** The company of `02-parties.yaml` whose eyes these are. */
  readonly companyId: string | undefined;
}

export interface TileDef {
  /** Unique in the area; the front page chooses and orders by `<area>.<id>`. */
  readonly id: string;
  /** The area's page that lists what was counted. */
  readonly page: string;
  readonly sides: readonly Side[];
  /** `undefined` when the area has nothing to say: no tile is shown. */
  readonly load: (reader: TileReader) => Promise<TileContent | undefined>;
}

/** A number of days in words; Arabic counts one, two, few and many each in its own way. */
export function days(count: number): Text {
  const ar = count === 1 ? 'يوم واحد' : count === 2 ? 'يومين' : count <= 10 ? 'أيام' : 'يومًا';
  return {
    en: `${String(count)} ${count === 1 ? 'day' : 'days'}`,
    ar: count <= 2 ? ar : `${String(count)} ${ar}`,
  };
}

/**
 * The first file a glob found, as data; `undefined` when the area's data is not in this copy.
 * The data is the invented demo's own, so its shape is stated, not checked again.
 */
export async function seed<T>(
  files: Record<string, () => Promise<unknown>>,
): Promise<T | undefined> {
  const [load] = Object.values(files);
  return load ? ((await load()) as { readonly default: T }).default : undefined;
}
