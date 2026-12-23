/**
 * Takes `[source…](address)` out of a line, with the brackets around it if it has them.
 *
 * Written by hand: an address of the reference may hold brackets, so it ends at the last `)` of
 * its unbroken run of characters, and a pattern that says so takes quadratic time on the text of
 * a model. Here every character is looked at a fixed number of times.
 */
const OPENING = '[source';
const SPACE = /\s/g;
const NOT_SPACE = /\S/g;

/** The index of the first match of a global pattern at or after `from`, or the end of the text. */
function next(pattern: RegExp, text: string, from: number): number {
  pattern.lastIndex = from;
  return pattern.exec(text)?.index ?? text.length;
}

interface Run {
  readonly end: number;
  /** Behind the last `)` of the address; `at` is that `)`, or -1. */
  readonly at: number;
  readonly after: number;
}

/** The last place in the run that can close the address. */
function runFrom(text: string, from: number, wrapped: boolean): Run {
  const end = next(SPACE, text, from);
  if (!wrapped) {
    const at = from + text.slice(from, end).lastIndexOf(')');
    return { end, at, after: at + 1 };
  }
  // Wrapped, a second `)` has to follow, with or without spaces before it.
  if (text[end - 1] === ')') {
    const outer = next(NOT_SPACE, text, end);
    if (text[outer] === ')') return { end, at: end - 1, after: outer + 1 };
  }
  // Within the run only: a search that may walk back past it is quadratic again.
  const at = from + text.slice(from, end).lastIndexOf('))');
  return { end, at, after: at + 2 };
}

/** Where the match would start: at the bracket around the link, if one is asked for. */
function startOf(text: string, link: number, wrapped: boolean): number {
  if (!wrapped) return link;
  let at = link - 1;
  while (at >= 0 && /\s/.test(text[at] ?? '')) at -= 1;
  return text[at] === '(' ? at : -1;
}

export function withoutSourceLinks(text: string, { wrapped }: { wrapped: boolean }): string {
  let out = '';
  let copied = 0;
  let label = -1;
  let run: Run | undefined;
  for (
    let link = text.indexOf(OPENING);
    link !== -1;
    link = text.indexOf(OPENING, Math.max(link + 1, copied))
  ) {
    if (label < link + OPENING.length) label = text.indexOf(']', link + OPENING.length);
    if (label === -1) break;
    const start = startOf(text, link, wrapped);
    if (start < copied || text[label + 1] !== '(') continue;
    const address = label + 2;
    if (!run || address > run.end) run = runFrom(text, address, wrapped);
    if (run.at < address) continue;
    out += `${text.slice(copied, start)} `;
    copied = run.after;
  }
  return out + text.slice(copied);
}
