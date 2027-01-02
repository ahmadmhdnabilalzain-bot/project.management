/**
 * Which chosen files belong to one drawing: the same name, as a PDF and as a DXF. An IFC model is a
 * drawing of its own.
 */
export interface FileGroup {
  /** Tells two groups of one name apart: a model and a sheet. */
  readonly id: string;
  /** The name without its ending, which is also the title offered. */
  readonly stem: string;
  /** The DXF first: the newest file is the one the revision goes out with, and the PDF wins. */
  readonly files: readonly File[];
}

export type Refusal = 'type' | 'dxf-off' | 'dwg' | 'ifc-off';

/** What this installation converts, beside PDF which it always takes. */
export interface Accepts {
  readonly acceptsDxf: boolean;
  readonly acceptsIfc: boolean;
}

/** AutoCAD's own format, which is not read here. */
export const isDwg = (file: File): boolean => /\.dwg$/i.test(file.name);

export interface Grouped {
  readonly groups: readonly FileGroup[];
  readonly refused: readonly { readonly file: File; readonly why: Refusal }[];
}

const ENDING = /\.(pdf|dxf|ifc)$/i;

function refusalOf(file: File, ending: string | undefined, accepts: Accepts): Refusal | undefined {
  if (ending === undefined) return isDwg(file) ? 'dwg' : 'type';
  if (ending === 'dxf' && !accepts.acceptsDxf) return 'dxf-off';
  return ending === 'ifc' && !accepts.acceptsIfc ? 'ifc-off' : undefined;
}

export function groupFiles(files: readonly File[], accepts: Accepts): Grouped {
  const refused: { file: File; why: Refusal }[] = [];
  const groups = new Map<string, { id: string; stem: string; files: File[] }>();
  for (const file of files) {
    const ending = ENDING.exec(file.name)?.[1]?.toLowerCase();
    const why = refusalOf(file, ending, accepts);
    if (why !== undefined) {
      refused.push({ file, why });
      continue;
      continue;
    }
    const stem = file.name.replace(ENDING, '');
    const key =
      ending === 'ifc' ? `model:${file.name.toLowerCase()}` : `sheet:${stem.toLowerCase()}`;
    const group = groups.get(key) ?? { id: key, stem, files: [] };
    if (ending === 'dxf') group.files.unshift(file);
    else group.files.push(file);
    groups.set(key, group);
  }
  return { groups: [...groups.values()], refused };
}

/**
 * The chosen files after more were chosen. A name stands once: the same file chosen again changes
 * nothing, and another file of that name takes its place.
 */
export function addFiles(current: readonly File[], chosen: readonly File[]): readonly File[] {
  let files = current;
  for (const file of chosen) {
    const name = file.name.toLowerCase();
    const held = files.find((other) => other.name.toLowerCase() === name);
    if (held?.size === file.size && held.lastModified === file.lastModified) continue;
    files = [...files.filter((other) => other !== held), file];
  }
  return files;
}

const ARABIC = /\p{Script=Arabic}/u;

/** A title is filed under the language it is written in. */
export const titleField = (title: string): { titleAr: string } | { titleEn: string } =>
  ARABIC.test(title) ? { titleAr: title } : { titleEn: title };
