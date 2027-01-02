/**
 * The words a query requires, read from PostgreSQL's `querytree` of it: the parts of a query that a
 * longer text can only satisfy better. Negations are already left out by the database.
 */
export type QueryTree =
  | { readonly word: string }
  | { readonly all: readonly QueryTree[] }
  | { readonly any: readonly QueryTree[] };

/** The phrases and the left-out parts of a whole query, each as `tsquery` text the database wrote. */
export interface QueryParts {
  readonly phrases: readonly string[];
  readonly excluded: readonly string[];
}

/** A quoted lexeme (a quote inside it is doubled), an operator or a bracket. */
const TOKEN = /\s*('(?:[^']|'')*'|<(?:-|\d+)>|[&|!()])/gy;

const tokensOf = (tree: string): string[] => {
  const tokens: string[] = [];
  TOKEN.lastIndex = 0;
  let read = 0;
  for (let found = TOKEN.exec(tree); found; found = TOKEN.exec(tree)) {
    tokens.push(found[1] ?? '');
    read = TOKEN.lastIndex;
  }
  if (tree.slice(read).trim() !== '') throw new Error('Unreadable query tree.');
  return tokens;
};

/** Reads a whole `tsquery`; the negated parts stand in the tree as their operand. */
function read(text: string): QueryParts & { readonly tree: QueryTree } {
  const tokens = tokensOf(text);
  const phrases: string[] = [];
  const excluded: string[] = [];
  let at = 0;
  const take = (wanted: (token: string) => boolean): boolean => {
    const token = tokens[at];
    if (token === undefined || !wanted(token)) return false;
    at += 1;
    return true;
  };
  const since = (start: number) => tokens.slice(start, at).join(' ');
  const unary = (): QueryTree => {
    if (take((token) => token === '!')) {
      const start = at;
      const operand = unary();
      excluded.push(since(start));
      return operand;
    }
    if (take((token) => token === '(')) {
      const inside = either();
      if (take((token) => token === ')')) return inside;
    } else {
      const token = tokens[at];
      if (token?.startsWith("'")) {
        at += 1;
        return { word: token };
      }
    }
    throw new Error('Unreadable query tree.');
  };
  /** The words of one phrase, or the single thing that is not in one. */
  const phrase = (): QueryTree[] => {
    const start = at;
    const parts = [unary()];
    while (take((token) => token.startsWith('<'))) parts.push(unary());
    if (parts.length > 1) phrases.push(since(start));
    return parts;
  };
  const both = (): QueryTree => {
    const parts = phrase();
    while (take((token) => token === '&')) parts.push(...phrase());
    return parts.length === 1 && parts[0] ? parts[0] : { all: parts };
  };
  const either = (): QueryTree => {
    const parts = [both()];
    while (take((token) => token === '|')) parts.push(both());
    return parts.length === 1 && parts[0] ? parts[0] : { any: parts };
  };
  const tree = either();
  if (at !== tokens.length) throw new Error('Unreadable query tree.');
  return { tree, phrases, excluded };
}

/**
 * `null` when the tree asks for no word (`''` or `T`, which a query of negations alone gives). The
 * words of a phrase are all required; whether they are adjacent is left to the full match.
 */
export function parseQueryTree(tree: string): QueryTree | null {
  if (tree === '' || tree === 'T') return null;
  const parsed = read(tree);
  // `querytree` leaves negations out, so one here is a text this was not meant to read.
  if (parsed.excluded.length > 0) throw new Error('Unreadable query tree.');
  return parsed.tree;
}

/** Of the text of a whole query, as the database prints a `tsquery`. */
export function queryParts(query: string): QueryParts {
  if (query === '') return { phrases: [], excluded: [] };
  const { phrases, excluded } = read(query);
  return { phrases, excluded };
}
