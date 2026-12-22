/**
 * Can two number patterns print the same reference? A pattern is a small regular language, so the
 * question is whether two of them share a word: both become automata that are walked together.
 * Bounded by the grammar (64 characters, 8 tokens), so no input can make it expensive.
 */
import type { PatternPart, ValueToken } from './number-pattern.js';

const DIGITS = '0123456789';
const NON_ZERO = DIGITS.slice(1);
const CODE = `ABCDEFGHIJKLMNOPQRSTUVWXYZ${DIGITS}`;
/** The longest code a token prints (`tokenCodeSchema`). */
const MAX_CODE_LENGTH = 16;

interface Edge {
  /** The characters the edge accepts; absent for an edge that consumes nothing. */
  readonly chars?: string;
  readonly to: number;
}

class Automaton {
  readonly edges: Edge[][] = [[]];
  end = 0;

  private state(): number {
    return this.edges.push([]) - 1;
  }

  private link(from: number, to: number, chars?: string): void {
    this.edges[from]?.push(chars === undefined ? { to } : { chars, to });
  }

  /** Appends one character of `chars` and returns the state after it. */
  private step(from: number, chars: string): number {
    const to = this.state();
    this.link(from, to, chars);
    return to;
  }

  literal(text: string): void {
    for (const character of text) this.end = this.step(this.end, character);
  }

  digits(count: number): void {
    for (let i = 0; i < count; i += 1) this.end = this.step(this.end, DIGITS);
  }

  code(): void {
    this.end = this.step(this.end, CODE);
    for (let i = 1; i < MAX_CODE_LENGTH; i += 1) {
      const next = this.step(this.end, CODE);
      this.link(this.end, next);
      this.end = next;
    }
  }

  /** Exactly `digits` digits (zero-padded), or a longer number that does not start with zero. */
  sequence(digits: number): void {
    const start = this.end;
    this.digits(digits);
    const padded = this.end;
    this.end = this.step(start, NON_ZERO);
    this.digits(digits);
    this.link(this.end, this.end, DIGITS);
    this.link(padded, this.end);
  }
}

function automatonOf(parts: readonly PatternPart[], projectCode: string): Automaton {
  const automaton = new Automaton();
  const byToken: Readonly<Record<ValueToken, () => void>> = {
    PROJ: () => {
      automaton.literal(projectCode);
    },
    YY: () => {
      automaton.digits(2);
    },
    ORG: () => {
      automaton.code();
    },
    DISC: () => {
      automaton.code();
    },
    TYPE: () => {
      automaton.code();
    },
    ZONE: () => {
      automaton.code();
    },
  };
  for (const part of parts) {
    if (part.kind === 'literal') automaton.literal(part.text);
    else if (part.kind === 'value') byToken[part.token]();
    else automaton.sequence(part.digits);
  }
  return automaton;
}

const shareACharacter = (a: string, b: string): boolean =>
  Array.from(a).some((character) => b.includes(character));

/** The pairs reachable from one pair of states by one edge of either or both automata. */
function successors(a: Automaton, b: Automaton, i: number, j: number): [number, number][] {
  const fromA = a.edges[i] ?? [];
  const fromB = b.edges[j] ?? [];
  const next: [number, number][] = [];
  for (const edge of fromA) if (edge.chars === undefined) next.push([edge.to, j]);
  for (const edge of fromB) if (edge.chars === undefined) next.push([i, edge.to]);
  for (const x of fromA) {
    for (const y of fromB) {
      if (x.chars !== undefined && y.chars !== undefined && shareACharacter(x.chars, y.chars)) {
        next.push([x.to, y.to]);
      }
    }
  }
  return next;
}

export function patternsOverlap(
  first: readonly PatternPart[],
  second: readonly PatternPart[],
  projectCode: string,
): boolean {
  const a = automatonOf(first, projectCode);
  const b = automatonOf(second, projectCode);
  const seen = new Set<number>([0]);
  const queue: [number, number][] = [[0, 0]];
  for (let pair = queue.pop(); pair !== undefined; pair = queue.pop()) {
    const [i, j] = pair;
    if (i === a.end && j === b.end) return true;
    for (const [x, y] of successors(a, b, i, j)) {
      const key = x * b.edges.length + y;
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push([x, y]);
    }
  }
  return false;
}
