/** Joins class names, skipping falsy entries. Tailwind classes are never built dynamically (the scanner needs literals). */
export function cx(...parts: readonly (string | false | null | undefined)[]): string {
  return parts.filter((part): part is string => typeof part === 'string' && part !== '').join(' ');
}
