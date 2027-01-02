/**
 * The naming pattern of a project (design 02 §2.4.7). Placeholders only, never a regular
 * expression, and matched without backtracking, so that no pattern makes a name slow to check.
 */
export interface NameParts {
  readonly PROJ: string;
  readonly ORG: string;
  readonly DISC: string;
  readonly TYPE: string;
}

type Segment =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'run'; readonly chars: RegExp; readonly min: number; readonly max: number };

const PLACEHOLDER = /\{(PROJ|ORG|DISC|TYPE|REV|ANY|SEQ:[1-9])\}/g;

const run = (chars: RegExp, min: number, max: number): Segment => ({
  kind: 'run',
  chars,
  min,
  max,
});

function segmentOf(name: string, parts: NameParts): Segment {
  if (name.startsWith('SEQ:')) {
    const digits = Number(name.slice(4));
    return run(/\d/, digits, digits);
  }
  if (name === 'ANY') return run(/[\s\S]/, 0, Number.POSITIVE_INFINITY);
  if (name === 'REV') return run(/[a-z0-9]/i, 1, 4);
  return { kind: 'text', text: parts[name as keyof NameParts] };
}

function compile(pattern: string, parts: NameParts): Segment[] {
  const segments: Segment[] = [];
  let from = 0;
  for (const found of pattern.matchAll(PLACEHOLDER)) {
    segments.push({ kind: 'text', text: pattern.slice(from, found.index) });
    segments.push(segmentOf(found[1] ?? '', parts));
    from = found.index + found[0].length;
  }
  segments.push({ kind: 'text', text: pattern.slice(from) });
  return segments;
}

/** The positions a segment can end at, from any of the positions it can start at. */
function ends(segment: Segment, name: string, starts: ReadonlySet<number>): Set<number> {
  const reached = new Set<number>();
  for (const start of starts) {
    if (segment.kind === 'text') {
      const end = start + segment.text.length;
      if (name.slice(start, end).toUpperCase() === segment.text.toUpperCase()) reached.add(end);
      continue;
    }
    for (let length = 0; length <= segment.max; length += 1) {
      if (length >= segment.min) reached.add(start + length);
      const next = name[start + length];
      if (next === undefined || !segment.chars.test(next)) break;
    }
  }
  return reached;
}

/** Whether a file's name, without its extension, follows the pattern. Case does not matter. */
export function followsPattern(pattern: string, filename: string, parts: NameParts): boolean {
  const name = filename.replace(/\.[A-Za-z0-9]{1,8}$/, '');
  let positions: ReadonlySet<number> = new Set([0]);
  for (const segment of compile(pattern, parts)) {
    positions = ends(segment, name, positions);
    if (positions.size === 0) return false;
  }
  return positions.has(name.length);
}
