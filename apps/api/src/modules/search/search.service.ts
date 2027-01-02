import {
  type ModuleSwitches,
  SEARCH_KINDS,
  type SearchHit,
  type SearchQuery,
  type SearchResponse,
} from '@pm/contracts';
import type { Database } from '../../platform/database/database.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  matchingWords,
  matchRecords,
  type PartialSearch,
  partialSearch,
  type RankedRecord,
  rankRecords,
  SEARCH_LIMITS,
  searchMatch,
  type SearchSource,
  type SearchSourceRegistry,
  type SearchViewer,
  snippetOf,
  wordsOf,
  type WindowCounter,
} from '../../platform/search/index.js';
import { admit, takeTenantPlace } from './search.guard.js';

export interface SearchDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly sources: Pick<SearchSourceRegistry, 'all'>;
  readonly counter: WindowCounter | undefined;
  readonly switches: Pick<ModuleSwitches, 'isRecordTypeEnabled'>;
  /** Counts and timing only: never the words searched or found. */
  readonly logger: { info(fields: Record<string, unknown>, message: string): void };
}

/**
 * One search over every registered kind of record (ADR-0016). Each source gives what the caller
 * may open; ranking, counts and snippets are made from that and nothing else.
 */
export class SearchService {
  constructor(private readonly dependencies: SearchDependencies) {}

  async search(
    viewer: SearchViewer,
    scope: RequestScope,
    { q, kind, limit }: SearchQuery,
  ): Promise<SearchResponse> {
    const { database, logger, counter } = this.dependencies;
    await admit(counter, viewer.principal.userId, Date.now());
    const startedAt = performance.now();
    const sources = this.sourcesFor(kind);
    const bounded: string[] = [];
    const groups = await database.withScope(scope, async (tx) => {
      await takeTenantPlace(tx, viewer.principal.tenantId);
      const found: SearchResponse['groups'] = [];
      const match = await searchMatch(tx, q);
      const partly = await partialSearch(tx, q);
      // One after another: they share the transaction's one connection.
      for (const source of sources) {
        const candidates = await source.find(tx, viewer, match);
        // Older matches of this kind may be missing: an operator sees it here.
        if (candidates.ids.length >= SEARCH_LIMITS.candidatesReadPerKind) bounded.push(source.kind);
        const ranked = await matchRecords(candidates, (records) => rankRecords(tx, q, records));
        const items = await hitsOf(tx, q, ranked.slice(0, limit));
        if (partly && ranked.length < limit) {
          const others = await partialsOf(tx, q, source, viewer, partly, ranked);
          const filling = await hitsOf(tx, q, others.slice(0, limit - ranked.length));
          items.push(...filling.map((hit) => ({ ...hit, partial: true as const })));
        }
        if (items.length > 0) found.push({ kind: source.kind, total: ranked.length, items });
      }
      return found;
    });
    const total = groups.reduce((sum, group) => sum + group.total, 0);
    logger.info(
      {
        projectId: viewer.projectId,
        kinds: sources.map((source) => source.kind),
        total,
        boundReached: bounded,
        durationMs: Math.round(performance.now() - startedAt),
      },
      'Search',
    );
    return { groups, total };
  }

  /** In the order of the kinds, and only of modules that are on. */
  private sourcesFor(kind: SearchQuery['kind']): SearchSource[] {
    const { sources, switches } = this.dependencies;
    return sources
      .all()
      .filter((source) => kind === undefined || source.kind === kind)
      .filter((source) => switches.isRecordTypeEnabled(source.recordType))
      .sort((a, b) => SEARCH_KINDS.indexOf(a.kind) - SEARCH_KINDS.indexOf(b.kind));
  }
}

/** The records of one kind that hold some of the words, without those that hold all of them. */
async function partialsOf(
  tx: TenantTransaction,
  q: string,
  source: SearchSource,
  viewer: SearchViewer,
  { match, query }: PartialSearch,
  full: readonly RankedRecord[],
): Promise<RankedRecord[]> {
  const taken = new Set(full.map(({ record }) => record.id));
  const { ids, read } = await source.find(tx, viewer, match);
  return matchRecords(
    { ids: ids.filter((id) => !taken.has(id)), read },
    (records) => rankRecords(tx, q, records, query),
    {
      cap: SEARCH_LIMITS.partialCandidatesPerKind,
      bound: SEARCH_LIMITS.partialCandidatesReadPerKind,
    },
  );
}

/** The page of one kind, with a snippet of each record's text where a word of it matched. */
async function hitsOf(
  tx: TenantTransaction,
  q: string,
  ranked: readonly RankedRecord[],
): Promise<SearchHit[]> {
  const texts = ranked.map(({ record }) => record.body.filter(Boolean).join(' '));
  const words = [...new Set(texts.flatMap(wordsOf))];
  const matching = await matchingWords(tx, q, words);
  return ranked.map(({ record }, i) => ({
    id: record.id,
    ref: record.reference,
    titleEn: record.titleEn,
    titleAr: record.titleAr,
    snippet: snippetOf(texts[i] ?? '', matching),
    updatedAt: record.updatedAt.toISOString(),
  }));
}
