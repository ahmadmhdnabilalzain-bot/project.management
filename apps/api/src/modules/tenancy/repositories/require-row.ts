/** `INSERT ... RETURNING` always yields a row; its absence is a bug worth failing loudly on. */
export function requireRow<T>(row: T | undefined): T {
  if (row === undefined) {
    throw new Error('INSERT ... RETURNING produced no row.');
  }
  return row;
}
