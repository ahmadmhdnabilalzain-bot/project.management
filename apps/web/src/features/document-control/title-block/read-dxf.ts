/**
 * The words of a DXF drawing and their places: the paper layouts, else the model. Text files only;
 * a binary DXF gives nothing. The file is untrusted, so it is only ever read line by line.
 */
import type { Word } from '@pm/contracts/title-block';

/** More than any title block needs; a file with more is read this far. */
const MAX_WORDS = 20_000;
const KINDS: ReadonlySet<string> = new Set(['TEXT', 'MTEXT', 'ATTRIB']);

export interface DxfSheet {
  readonly words: readonly Word[];
  /** The paper of the first layout, where the file says it. */
  readonly paperMm?: readonly [number, number];
}

/** What AutoCAD writes for a sign, or for underlining and the like, which is left out. */
const SIGNS: Readonly<Record<string, string>> = {
  c: '⌀',
  d: '°',
  p: '±',
  '%': '%',
  u: '',
  o: '',
  k: '',
};

/** Text carries its codes and, in MTEXT, its formatting in itself. */
const plain = (text: string): string =>
  text
    .replace(/\\U\+([0-9a-f]{4})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/%%([cdpuok%])/gi, (_, code: string) => SIGNS[code.toLowerCase()] ?? '')
    .replace(/\\P/g, ' ')
    .replace(/\\[ACcfFHQTWp][^;\\{}]{0,200};/g, '')
    .replace(/\\[LlOoKk]/g, '')
    .replace(/[{}]/g, '');

const quarter = (degrees: number) => (((Math.round(degrees / 90) % 4) + 4) % 4) as 0 | 1 | 2 | 3;

export function readDxf(source: string): DxfSheet {
  const lines = source.split(/\r?\n/);
  const paper: Word[] = [];
  const model: Word[] = [];
  let paperMm: [number, number] | undefined;
  let kind = '';
  let values = new Map<number, string>();
  let extra = '';
  /** Inside the block that holds a layout other than the open one. */
  let isPaperBlock = false;

  const end = () => {
    if (kind === 'BLOCK') isPaperBlock = /^\*paper_space/i.test(values.get(2) ?? '');
    if (kind === 'ENDBLK') isPaperBlock = false;
    if (kind === 'LAYOUT' && !paperMm) {
      const [width, height] = [Number(values.get(44)), Number(values.get(45))];
      // The model's layout carries a paper too.
      if (width > 0 && height > 0 && !/^model$/i.test(values.get(1) ?? '')) {
        paperMm = [width, height];
      }
    }
    if (!KINDS.has(kind)) return;
    const text = plain(extra + (values.get(1) ?? ''));
    const [x, y, size] = [Number(values.get(10)), Number(values.get(20)), Number(values.get(40))];
    if (text.trim() === '' || !Number.isFinite(x + y + size)) return;
    const onPaper = isPaperBlock || values.get(67)?.trim() === '1';
    const target = onPaper ? paper : model;
    if (target.length >= MAX_WORDS) return;
    const tag = kind === 'ATTRIB' ? values.get(2) : undefined;
    target.push({
      text,
      x,
      y,
      size,
      turn: quarter(Number(values.get(50) ?? 0)),
      ...(tag === undefined ? {} : { tag }),
    });
  };

  for (let index = 0; index + 1 < lines.length; index += 2) {
    const code = Number(lines[index]);
    const value = lines[index + 1] ?? '';
    if (code === 0) {
      end();
      kind = value.trim();
      values = new Map();
      extra = '';
    } else if (code === 3 && kind === 'MTEXT') {
      extra += value;
    } else if (code === 1 && kind === 'LAYOUT') {
      // A layout's object holds a plot-settings name under the same code first; its own is last.
      values.set(1, value);
    } else if (!values.has(code)) {
      values.set(code, value);
    }
  }
  end();
  return { words: paper.length > 0 ? paper : model, ...(paperMm ? { paperMm } : {}) };
}
