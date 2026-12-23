import type { EmirateCode } from '@pm/rules';
import type { KnowledgeEntry } from './build.js';
import { alternativesOf } from './glossary.js';
import { emiratesNamed, STOP_WORDS, wordsOf } from './words.js';

export const DEFAULT_RESULTS = 8;
export const MAX_RESULTS = 20;

/**
 * How much of a question an entry must hold to be shown, weighed by how rare each word is: of the
 * whole entry, and of one of its lines with the headings. Below either, it is not in the reference.
 */
const ENTRY_COVERAGE = 0.7;
/** "FED-TEL-002 … — removed." says that there is no such entry any more: it answers nothing. */
const REMOVED = /^[*#\s-]*[A-Z]+(?:-[A-Z0-9]+)+(?: and [A-Z0-9-]+)? — removed\b/;
const LINE_COVERAGE = 0.5;

export interface SearchQuery {
  readonly text: string;
  readonly projectEmirate: EmirateCode | null;
  /** Another emirate, asked for. */
  readonly emirate?: EmirateCode | undefined;
  readonly topic?: string | undefined;
  readonly authority?: string | undefined;
  readonly limit?: number | undefined;
}

export interface SearchHit {
  readonly entry: KnowledgeEntry;
  /** The entry is of an emirate that is not the project's. */
  readonly otherEmirate: boolean;
}

export interface SearchResult {
  /** `not_in_reference` never means that no such rule exists. */
  readonly outcome: 'found' | 'not_in_reference';
  /** The emirates searched; the federal rules are always searched. */
  readonly emirates: readonly EmirateCode[];
  readonly results: readonly SearchHit[];
}

interface Indexed {
  readonly entry: KnowledgeEntry;
  readonly counts: ReadonlyMap<string, number>;
  readonly length: number;
  readonly lines: readonly ReadonlySet<string>[];
}

function index(entry: KnowledgeEntry): Indexed {
  const counts = new Map<string, number>();
  let length = 0;
  const add = (text: string, weight: number): void => {
    for (const word of wordsOf(text)) {
      counts.set(word, (counts.get(word) ?? 0) + weight);
      length += weight;
    }
  };
  add(entry.title, 2);
  add(entry.section.join(' '), 0.5);
  add(entry.statement, 1);
  // A time of day written as figures is still about hours.
  if (/\b\d{2}:\d{2}\b/.test(entry.statement)) add('hours', 1);
  const headings = wordsOf([entry.title, ...entry.section].join(' '));
  const lines = entry.statement.split('\n').map((line) => new Set([...headings, ...wordsOf(line)]));
  return { entry, counts, length, lines };
}

export function createSearch(entries: readonly KnowledgeEntry[]) {
  const indexed = entries.filter((entry) => !REMOVED.test(entry.statement)).map(index);
  const average = indexed.reduce((sum, item) => sum + item.length, 0) / (indexed.length || 1);
  const holding = new Map<string, number[]>();
  indexed.forEach((item, position) => {
    for (const word of item.counts.keys()) {
      const list = holding.get(word);
      if (list) list.push(position);
      else holding.set(word, [position]);
    }
  });
  const rarity = (alternatives: readonly string[]): number => {
    const found = new Set(alternatives.flatMap((word) => holding.get(word) ?? [])).size;
    return Math.log(1 + (indexed.length - found + 0.5) / (found + 0.5));
  };

  return (query: SearchQuery): SearchResult => {
    const named = emiratesNamed(query.text);
    const asked = query.emirate
      ? [query.emirate]
      : named.emirates.filter((emirate) => emirate !== query.projectEmirate);
    const emirates = asked.length > 0 ? asked : query.projectEmirate ? [query.projectEmirate] : [];
    const concepts = [...new Set(wordsOf(named.rest))]
      .filter((word) => !STOP_WORDS.has(word))
      .map((word) => {
        const alternatives = alternativesOf(word);
        return { alternatives, rarity: rarity(alternatives) };
      });
    const total = concepts.reduce((sum, concept) => sum + concept.rarity, 0);
    const share = (holds: (word: string) => boolean): number =>
      concepts.reduce((sum, c) => sum + (c.alternatives.some(holds) ? c.rarity : 0), 0) / total;

    const topic = query.topic?.toLowerCase();
    const authority = query.authority?.toLowerCase();
    const inScope = ({ entry }: Indexed): boolean =>
      (entry.jurisdiction === 'federal' || emirates.includes(entry.jurisdiction)) &&
      (!topic ||
        entry.topicCode.toLowerCase().includes(topic) ||
        entry.topic.toLowerCase().includes(topic)) &&
      (!authority || entry.authorities.some((name) => name.toLowerCase() === authority));

    const hits = (total > 0 ? indexed.filter(inScope) : []).flatMap((item) => {
      if (share((word) => item.counts.has(word)) < ENTRY_COVERAGE) return [];
      const near = Math.max(...item.lines.map((line) => share((word) => line.has(word))));
      if (near < LINE_COVERAGE) return [];
      const norm = 1.2 * (0.25 + 0.75 * (item.length / average));
      const relevance = concepts.reduce((sum, concept) => {
        const count = concept.alternatives.reduce((n, w) => n + (item.counts.get(w) ?? 0), 0);
        return sum + (concept.rarity * count * 2.2) / (count + norm);
      }, 0);
      return [{ entry: item.entry, score: relevance * near * near }];
    });
    hits.sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id));

    const results = hits
      .slice(0, Math.min(query.limit ?? DEFAULT_RESULTS, MAX_RESULTS))
      .map(({ entry }) => ({
        entry,
        otherEmirate:
          entry.jurisdiction !== 'federal' && entry.jurisdiction !== query.projectEmirate,
      }));
    return { outcome: results.length > 0 ? 'found' : 'not_in_reference', emirates, results };
  };
}
