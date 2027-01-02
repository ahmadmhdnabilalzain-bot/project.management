import { AUTHORITY_CANDIDATE_PACKS, type EmirateCode } from '@pm/rules';
import type { Knowledge, KnowledgeEntry } from './build.js';
import type { EmirateStanding } from './jurisdiction.js';
import { createSearch, type SearchQuery, type SearchResult } from './search.js';

export const NOT_CONFIRMED = 'not confirmed at the source';
export const NOT_CONFIRMED_AR = 'لم يتم التأكد منه من المصدر';
export const EMIRATE_NOT_RECORDED =
  "The project's emirate is not recorded; confirm that these rules apply.";
export const EMIRATE_NOT_RECORDED_AR =
  'إمارة المشروع غير مسجلة، يرجى التأكد من أن هذه القواعد تنطبق.';

export interface CorpusEntry extends KnowledgeEntry {
  /** Set on every `U` entry, and shown with it. */
  readonly notice: typeof NOT_CONFIRMED | null;
  readonly noticeAr: typeof NOT_CONFIRMED_AR | null;
  /** Keys of the rule data (`@pm/rules`) that cite this entry. Approvals and dates live there. */
  readonly ruleKeys: readonly string[];
}

export interface ProjectCodeBasis {
  /** `null` while the project's emirate is not known: only the federal rules apply for certain. */
  readonly projectEmirate: EmirateCode | null;
}

export interface CorpusSearchResult extends Omit<SearchResult, 'results'> {
  readonly results: readonly (EmirateStanding & { readonly entry: CorpusEntry })[];
}

/** The reference behind the port of ADR-0008 H1. Deterministic: no model, no outside call. */
export interface CodeCorpusPort {
  readonly version: string;
  entry(id: string): CorpusEntry | undefined;
  /** The entries a run may be given: those of the basis. Unknown ids are left out. */
  getClauses(ids: readonly string[], basis: ProjectCodeBasis): readonly CorpusEntry[];
  search(query: SearchQuery): CorpusSearchResult;
}

interface Cited {
  readonly value?: { readonly basis?: { readonly references?: readonly string[] } };
}

function ruleKeysByEntry(): ReadonlyMap<string, readonly string[]> {
  const keys = new Map<string, Set<string>>();
  for (const rule of AUTHORITY_CANDIDATE_PACKS.flatMap((pack) => [...pack.rules])) {
    for (const id of (rule.value as Cited).value?.basis?.references ?? []) {
      keys.set(id, (keys.get(id) ?? new Set()).add(rule.key));
    }
  }
  return new Map([...keys].map(([id, set]) => [id, [...set].sort()]));
}

export function createCodeCorpus(knowledge: Knowledge): CodeCorpusPort {
  const ruleKeys = ruleKeysByEntry();
  const entries: CorpusEntry[] = knowledge.entries.map((entry) => ({
    ...entry,
    ruleKeys: ruleKeys.get(entry.id) ?? [],
    notice: entry.mark === 'U' ? NOT_CONFIRMED : null,
    noticeAr: entry.mark === 'U' ? NOT_CONFIRMED_AR : null,
  }));
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const search = createSearch(entries);
  return {
    version: knowledge.version,
    entry: (id) => byId.get(id),
    getClauses: (ids, { projectEmirate }) =>
      ids.flatMap((id) => {
        const entry = byId.get(id);
        const applies =
          entry && (entry.jurisdiction === 'federal' || entry.jurisdiction === projectEmirate);
        return applies ? [entry] : [];
      }),
    search: (query) => {
      const found = search(query);
      return {
        ...found,
        results: found.results.flatMap(({ entry, ...standing }) => {
          const known = byId.get(entry.id);
          return known ? [{ entry: known, ...standing }] : [];
        }),
      };
    },
  };
}
