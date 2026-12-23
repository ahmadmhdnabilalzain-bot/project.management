/**
 * The closed grammar of a record number pattern (spec 02 section 4.2). A pattern is data typed by a
 * user, so it is read by hand, one character at a time: no regular expression is ever built from it.
 *
 *   pattern := (literal | token)+          at most MAX_PATTERN_LENGTH characters
 *   literal := A-Z 0-9 - _ / .
 *   token   := {PROJ} {ORG} {DISC} {TYPE} {ZONE} {LEVEL} {YY} {YYYY} {SEQ:1..8}
 *
 * Exactly one `{SEQ:n}`, and a separator (- _ / .) between any two tokens, so that two different
 * sets of values can never print the same number.
 */
export const SEQUENCE_SCOPES = [
  'project_type',
  'project_type_discipline',
  'originator_org',
] as const;
export type SequenceScope = (typeof SEQUENCE_SCOPES)[number];

export const MAX_PATTERN_LENGTH = 64;
export const MAX_PATTERN_TOKENS = 8;
const MAX_SEQUENCE_DIGITS = 8;

const VALUE_TOKENS = ['PROJ', 'ORG', 'DISC', 'TYPE', 'ZONE', 'LEVEL', 'YY', 'YYYY'] as const;
export type ValueToken = (typeof VALUE_TOKENS)[number];

export type PatternPart =
  | { readonly kind: 'literal'; readonly text: string }
  | { readonly kind: 'value'; readonly token: ValueToken }
  | { readonly kind: 'sequence'; readonly digits: number };

export const PATTERN_PROBLEMS = {
  length: 'LENGTH',
  character: 'CHARACTER',
  token: 'UNKNOWN_TOKEN',
  tokenCount: 'TOO_MANY_TOKENS',
  sequence: 'ONE_SEQUENCE_REQUIRED',
  separator: 'SEPARATOR_REQUIRED',
  scopeToken: 'SCOPE_TOKEN_REQUIRED',
} as const;
export type PatternProblem = (typeof PATTERN_PROBLEMS)[keyof typeof PATTERN_PROBLEMS];

export type ParsedPattern =
  | { readonly ok: true; readonly parts: readonly PatternPart[] }
  | { readonly ok: false; readonly problem: PatternProblem };

/** The values a caller supplies; `year` and `sequence` come from the database. */
export interface TokenValues {
  readonly originatorCode?: string | undefined;
  readonly disciplineCode?: string | undefined;
  readonly typeCode?: string | undefined;
  readonly zoneCode?: string | undefined;
  readonly levelCode?: string | undefined;
}

export interface FormatValues extends TokenValues {
  readonly projectCode: string;
  /** Four digits; `{YY}` prints the last two. */
  readonly year: string;
  readonly sequence: number;
}

const SEPARATORS = '-_/.';
const LITERALS = `ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789${SEPARATORS}`;

/** What a scope counts by, so the pattern must print it: otherwise two counters print one number. */
const SCOPE_TOKENS: Readonly<Record<SequenceScope, readonly ValueToken[]>> = {
  project_type: [],
  project_type_discipline: ['TYPE', 'DISC'],
  originator_org: ['ORG'],
};

const fail = (problem: PatternProblem): ParsedPattern => ({ ok: false, problem });

function parseToken(body: string): PatternPart | undefined {
  const value = VALUE_TOKENS.find((token) => token === body);
  if (value !== undefined) return { kind: 'value', token: value };
  const digits = Number(body.slice('SEQ:'.length));
  const isSequence = body === `SEQ:${String(digits)}`;
  return isSequence && digits >= 1 && digits <= MAX_SEQUENCE_DIGITS
    ? { kind: 'sequence', digits }
    : undefined;
}

/** Splits the text into literals and tokens. Linear in the (bounded) length. */
function readParts(pattern: string): ParsedPattern {
  const parts: PatternPart[] = [];
  let literal = '';
  let index = 0;
  while (index < pattern.length) {
    const character = pattern.charAt(index);
    if (character !== '{') {
      if (!LITERALS.includes(character)) return fail(PATTERN_PROBLEMS.character);
      literal += character;
      index += 1;
      continue;
    }
    const end = pattern.indexOf('}', index);
    const token = end === -1 ? undefined : parseToken(pattern.slice(index + 1, end));
    if (token === undefined) return fail(PATTERN_PROBLEMS.token);
    if (literal !== '') parts.push({ kind: 'literal', text: literal });
    literal = '';
    parts.push(token);
    index = end + 1;
  }
  if (literal !== '') parts.push({ kind: 'literal', text: literal });
  return { ok: true, parts };
}

function tokensAreSeparated(parts: readonly PatternPart[]): boolean {
  let separated = true;
  for (const part of parts) {
    if (part.kind === 'literal') {
      separated ||= Array.from(SEPARATORS).some((separator) => part.text.includes(separator));
    } else {
      if (!separated) return false;
      separated = false;
    }
  }
  return true;
}

export function parseNumberPattern(pattern: string, scope: SequenceScope): ParsedPattern {
  if (pattern.length === 0 || pattern.length > MAX_PATTERN_LENGTH) {
    return fail(PATTERN_PROBLEMS.length);
  }
  const read = readParts(pattern);
  if (!read.ok) return read;
  const { parts } = read;
  if (parts.filter((part) => part.kind !== 'literal').length > MAX_PATTERN_TOKENS) {
    return fail(PATTERN_PROBLEMS.tokenCount);
  }
  if (parts.filter((part) => part.kind === 'sequence').length !== 1) {
    return fail(PATTERN_PROBLEMS.sequence);
  }
  if (!tokensAreSeparated(parts)) return fail(PATTERN_PROBLEMS.separator);
  const printed = new Set(parts.map((part) => (part.kind === 'value' ? part.token : '')));
  return SCOPE_TOKENS[scope].every((token) => printed.has(token))
    ? read
    : fail(PATTERN_PROBLEMS.scopeToken);
}

/** The value of one token, or undefined when the caller did not supply it. */
function valueOf(token: ValueToken, values: FormatValues): string | undefined {
  const byToken: Readonly<Record<ValueToken, string | undefined>> = {
    PROJ: values.projectCode,
    ORG: values.originatorCode,
    DISC: values.disciplineCode,
    TYPE: values.typeCode,
    ZONE: values.zoneCode,
    LEVEL: values.levelCode,
    YY: values.year.slice(-2),
    YYYY: values.year,
  };
  return byToken[token];
}

/** The number, or undefined when a token has no value. A long sequence is never truncated. */
export function formatPattern(
  parts: readonly PatternPart[],
  values: FormatValues,
): string | undefined {
  const printed = parts.map((part) => {
    if (part.kind === 'literal') return part.text;
    if (part.kind === 'value') return valueOf(part.token, values);
    return String(values.sequence).padStart(part.digits, '0');
  });
  return printed.includes(undefined) ? undefined : printed.join('');
}

/** The tokens of the pattern that `values` gives no value, so nothing can be printed for them. */
export function tokensWithoutValue(
  parts: readonly PatternPart[],
  values: FormatValues,
): ValueToken[] {
  return parts.flatMap((part) =>
    part.kind === 'value' && valueOf(part.token, values) === undefined ? [part.token] : [],
  );
}

/** Which counter of a series a record draws from, or undefined when a needed value is missing. */
export function scopeKeyOf(scope: SequenceScope, values: TokenValues): string | undefined {
  if (scope === 'project_type') return '';
  if (scope === 'originator_org') return values.originatorCode;
  const { typeCode, disciplineCode } = values;
  return typeCode === undefined || disciplineCode === undefined
    ? undefined
    : `${typeCode}|${disciplineCode}`;
}

/** The format a series has until a project stores its own (spec 01 section 4.3). */
export function defaultPattern(series: string): string {
  return `${series}-{PROJ}-{SEQ:4}`;
}
