/** Which chosen files belong to one drawing: the same name, as a PDF and as a DXF. */
export interface FileGroup {
  /** The name without its ending, which is also the title offered. */
  readonly stem: string;
  /** The DXF first: the newest file is the one the revision goes out with, and the PDF wins. */
  readonly files: readonly File[];
}

export type Refusal = 'type' | 'dxf-off';

export interface Grouped {
  readonly groups: readonly FileGroup[];
  readonly refused: readonly { readonly file: File; readonly why: Refusal }[];
}

const ENDING = /\.(pdf|dxf)$/i;

export function groupFiles(files: readonly File[], acceptsDxf: boolean): Grouped {
  const refused: { file: File; why: Refusal }[] = [];
  const groups = new Map<string, { stem: string; files: File[] }>();
  for (const file of files) {
    const ending = ENDING.exec(file.name)?.[1]?.toLowerCase();
    if (ending === undefined || (ending === 'dxf' && !acceptsDxf)) {
      refused.push({ file, why: ending === 'dxf' ? 'dxf-off' : 'type' });
      continue;
    }
    const stem = file.name.replace(ENDING, '');
    const group = groups.get(stem.toLowerCase()) ?? { stem, files: [] };
    if (ending === 'dxf') group.files.unshift(file);
    else group.files.push(file);
    groups.set(stem.toLowerCase(), group);
  }
  return { groups: [...groups.values()], refused };
}

const ARABIC = /\p{Script=Arabic}/u;

/** A title is filed under the language it is written in. */
export const titleField = (title: string): { titleAr: string } | { titleEn: string } =>
  ARABIC.test(title) ? { titleAr: title } : { titleEn: title };
