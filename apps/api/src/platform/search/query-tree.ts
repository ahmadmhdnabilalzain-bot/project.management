/**
 * The words a query requires, read from PostgreSQL's `querytree` of it: the parts of a query that a
 * longer text can only satisfy better. Negations are already left out by the database.
 */
export type QueryTree =
  | { readonly word: string }
  | { readonly all: readonly QueryTree[] }
  | { readonly any: readonly QueryTree[] };

/** A quoted lexeme (a quote inside it is doubled), an operator or a bracket. */
const TOKEN = /\s*('(?:[^']|'')*'|<(?:-|\d+)>|[&|()])/gy;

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

/**
 * `null` when the tree asks for no word (`''` or `T`, which a query of negations alone gives). The
 * words of a phrase are all required; whether they are adjacent is left to the full match.
 */
export function parseQueryTree(tree: string): QueryTree | null {
  if (tree === '' || tree === 'T') return null;
  const tokens = tokensOf(tree);
  let at = 0;
  const take = (wanted: (token: string) => boolean): boolean => {
    const token = tokens[at];
    if (token === undefined || !wanted(token)) return false;
    at += 1;
    return true;
  };
  const primary = (): QueryTree => {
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
  const both = (): QueryTree => {
    const parts = [primary()];
    while (take((token) => token === '&' || token.startsWith('<'))) parts.push(primary());
    return parts.length === 1 && parts[0] ? parts[0] : { all: parts };
  };
  const either = (): QueryTree => {
    const parts = [both()];
    while (take((token) => token === '|')) parts.push(both());
    return parts.length === 1 && parts[0] ? parts[0] : { any: parts };
  };
  const parsed = either();
  if (at !== tokens.length) throw new Error('Unreadable query tree.');
  return parsed;
}
