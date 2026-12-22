/** An empty or blank variable is the same as an unset one (Compose and Helm pass empty strings). */
export const blankToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;
