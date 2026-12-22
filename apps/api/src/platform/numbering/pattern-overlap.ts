/**
 * Can two number patterns print the same reference? A pattern is a small regular language, so the
 * question is whether two of them share a word: both become automata that are walked together.
 * Bounded by the grammar (64 characters, 8 tokens), so no input can make it expensive.
 *
 * A free code (originator, discipline, type, zone, level) is never matched against literal text (the
 * pattern's own, or the project code): a code could spell anything, and assuming so would refuse
 * the patterns projects use. The register still refuses a reference that already exists.
 */
import type { PatternPart, ValueToken } from './number-pattern.js';

const DIGITS = '0123456789';
const NON_ZERO = DIGITS.slice(1);
const CODE = `ABCDEFGHIJKLMNOPQRSTUVWXYZ${DIGITS}`;
/** The longest code a token prints (`tokenCodeSchema`). */
const MAX_CODE_LENGTH = 16;

interface Accepts {
  readonly kind: 'literal' | 'digit' | 'code';
  readonly chars: string;
}

interface Edge {
  /** What the edge consumes; absent for an edge that consumes nothing. */
  readonly on?: Accepts;
  readonly to: number;
}

const digit = (chars: string): Accepts => ({ kind: 'digit', chars });
const CODE_CHARACTER: Accepts = { kind: 'code', chars: CODE };

class Automaton {
  readonly edges: Edge[][] = [[]];
  end = 0;

  private state(): number {
    return this.edges.push([]) - 1;
  }

  private link(from: number, to: number, on?: Accepts): void {
    this.edges[from]?.push(on === undefined ? { to } : { on, to });
  }

  /** Appends one consumed character and returns the state after it. */
  private step(from: number, on: Accepts): number {
    const to = this.state();
    this.link(from, to, on);
    return to;
  }

  literal(text: string): void {
    for (const character of text) {
      this.end = this.step(this.end, { kind: 'literal', chars: character });
    }
  }

  digits(count: number): void {
    for (let i = 0; i < count; i += 1) this.end = this.step(this.end, digit(DIGITS));
  }

  code(): void {
    this.end = this.step(this.end, CODE_CHARACTER);
    for (let i = 1; i < MAX_CODE_LENGTH; i += 1) {
      const next = this.step(this.end, CODE_CHARACTER);
      this.link(this.end, next);
      this.end = next;
    }
  }

  /** Exactly `digits` digits (zero-padded), or a longer number that does not start with zero. */
  sequence(digits: number): void {
    const start = this.end;
    this.digits(digits);
    const padded = this.end;
    this.end = this.step(start, digit(NON_ZERO));
    this.digits(digits);
    this.link(this.end, this.end, digit(DIGITS));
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
    YYYY: () => {
      automaton.digits(4);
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
    LEVEL: () => {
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

/** Whether two edges can consume the same character (see the rule on free codes above). */
function canAgree(a: Accepts, b: Accepts): boolean {
  const kinds = [a.kind, b.kind];
  if (kinds.includes('code') && kinds.includes('literal')) return false;
  return Array.from(a.chars).some((character) => b.chars.includes(character));
}

/** The pairs reachable from one pair of states by one edge of either or both automata. */
function successors(a: Automaton, b: Automaton, i: number, j: number): [number, number][] {
  const fromA = a.edges[i] ?? [];
  const fromB = b.edges[j] ?? [];
  const next: [number, number][] = [];
  for (const edge of fromA) if (edge.on === undefined) next.push([edge.to, j]);
  for (const edge of fromB) if (edge.on === undefined) next.push([i, edge.to]);
  for (const x of fromA) {
    for (const y of fromB) {
      if (x.on !== undefined && y.on !== undefined && canAgree(x.on, y.on)) {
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
