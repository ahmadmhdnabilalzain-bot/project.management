/**
 * The one parse of a signed device body (design 06 section 4.1). A device signs the canonical
 * (RFC 8785) form of the JSON it sends, so the server must read exactly the value the device meant:
 *
 * - invalid UTF-8, a byte order mark and lone surrogate escapes are refused;
 * - a repeated member name is refused (`JSON.parse` would silently keep the last one, so two
 *   parsers could read two different messages from the same bytes);
 * - an integer outside the safe range is refused (`9007199254740993` would silently become
 *   `9007199254740992` and sign as a different number);
 * - nesting is capped.
 *
 * Every failure is a `StrictJsonError`; the caller answers the generic 401, because bytes that do
 * not parse this way never authenticated as a message.
 */
export class StrictJsonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StrictJsonError';
  }
}

const MAX_DEPTH = 32;
const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/;
const SAFE = BigInt(Number.MAX_SAFE_INTEGER);

class Reader {
  private position = 0;
  constructor(private readonly text: string) {}

  value(depth: number): unknown {
    if (depth > MAX_DEPTH) {
      throw new StrictJsonError('nested too deeply');
    }
    this.whitespace();
    const char = this.text[this.position];
    if (char === '{') {
      return this.object(depth);
    }
    if (char === '[') {
      return this.array(depth);
    }
    if (char === '"') {
      return this.string();
    }
    for (const [word, result] of [
      ['true', true],
      ['false', false],
      ['null', null],
    ] as const) {
      if (this.text.startsWith(word, this.position)) {
        this.position += word.length;
        return result;
      }
    }
    return this.number();
  }

  end(): void {
    this.whitespace();
    if (this.position !== this.text.length) {
      throw new StrictJsonError('unexpected content after the value');
    }
  }

  private whitespace(): void {
    while (' \t\n\r'.includes(this.text[this.position] ?? 'x')) {
      this.position += 1;
    }
  }

  private expect(char: string): void {
    if (this.text[this.position] !== char) {
      throw new StrictJsonError(`expected ${char}`);
    }
    this.position += 1;
  }

  private object(depth: number): unknown {
    this.expect('{');
    const result: Record<string, unknown> = {};
    const seen = new Set<string>();
    this.whitespace();
    if (this.text[this.position] === '}') {
      this.position += 1;
      return result;
    }
    for (;;) {
      this.whitespace();
      const name = this.string();
      if (seen.has(name)) {
        throw new StrictJsonError('repeated member name');
      }
      seen.add(name);
      this.whitespace();
      this.expect(':');
      // defineProperty: a member named `__proto__` stays an own property, never the prototype.
      Object.defineProperty(result, name, {
        value: this.value(depth + 1),
        enumerable: true,
        writable: true,
        configurable: true,
      });
      this.whitespace();
      if (this.text[this.position] === ',') {
        this.position += 1;
        continue;
      }
      this.expect('}');
      return result;
    }
  }

  private array(depth: number): unknown {
    this.expect('[');
    const result: unknown[] = [];
    this.whitespace();
    if (this.text[this.position] === ']') {
      this.position += 1;
      return result;
    }
    for (;;) {
      result.push(this.value(depth + 1));
      this.whitespace();
      if (this.text[this.position] === ',') {
        this.position += 1;
        continue;
      }
      this.expect(']');
      return result;
    }
  }

  private string(): string {
    this.expect('"');
    let out = '';
    for (;;) {
      const char = this.text[this.position];
      if (char === undefined) {
        throw new StrictJsonError('unterminated string');
      }
      this.position += 1;
      if (char === '"') {
        return out;
      }
      if (char < ' ') {
        throw new StrictJsonError('control character in string');
      }
      out += char === '\\' ? this.escape() : char;
    }
  }

  private escape(): string {
    const code = this.text[this.position];
    this.position += 1;
    const simple: Record<string, string> = {
      '"': '"',
      '\\': '\\',
      '/': '/',
      b: '\b',
      f: '\f',
      n: '\n',
      r: '\r',
      t: '\t',
    };
    if (code !== undefined && code in simple) {
      return simple[code] ?? '';
    }
    if (code !== 'u') {
      throw new StrictJsonError('bad escape');
    }
    const unit = this.hex4();
    if (unit >= 0xdc00 && unit <= 0xdfff) {
      throw new StrictJsonError('lone low surrogate');
    }
    if (unit >= 0xd800 && unit <= 0xdbff) {
      if (this.text[this.position] !== '\\' || this.text[this.position + 1] !== 'u') {
        throw new StrictJsonError('lone high surrogate');
      }
      this.position += 2;
      const low = this.hex4();
      if (low < 0xdc00 || low > 0xdfff) {
        throw new StrictJsonError('lone high surrogate');
      }
      return String.fromCharCode(unit, low);
    }
    return String.fromCharCode(unit);
  }

  private hex4(): number {
    const digits = this.text.slice(this.position, this.position + 4);
    if (!/^[0-9a-fA-F]{4}$/.test(digits)) {
      throw new StrictJsonError('bad unicode escape');
    }
    this.position += 4;
    return Number.parseInt(digits, 16);
  }

  private number(): number {
    const match = NUMBER.exec(this.text.slice(this.position));
    if (match === null) {
      throw new StrictJsonError('unexpected token');
    }
    this.position += match[0].length;
    const isInteger = match[2] === undefined && match[3] === undefined;
    if (isInteger) {
      const big = BigInt(match[0]);
      if (big > SAFE || big < -SAFE) {
        throw new StrictJsonError('integer outside the safe range');
      }
    }
    const value = Number(match[0]);
    if (!Number.isFinite(value)) {
      throw new StrictJsonError('number out of range');
    }
    return value;
  }
}

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Parses `bytes` once, strictly. Throws `StrictJsonError` for anything that is not one clean JSON value. */
export function parseStrictJson(bytes: Uint8Array): unknown {
  let text: string;
  try {
    text = decoder.decode(bytes);
  } catch {
    throw new StrictJsonError('not valid UTF-8');
  }
  if (text.startsWith('﻿')) {
    throw new StrictJsonError('byte order mark');
  }
  const reader = new Reader(text);
  const value = reader.value(0);
  reader.end();
  return value;
}
