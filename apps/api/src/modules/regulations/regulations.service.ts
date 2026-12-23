import { type CodeCorpusPort, type CorpusEntry, DEFAULT_RESULTS } from '@pm/regulations';
import type { EmirateCode } from '@pm/rules';
import type {
  RegulationEntry,
  RegulationSearch,
  SearchRegulationsQuery,
} from './regulations.contract.js';
import type { ProjectEmirateSource } from './project-emirate.js';

export const FOUND_MESSAGE =
  'Entries of the reference that hold the words of the question. Read each before relying on it.';
export const NOT_IN_REFERENCE_MESSAGE =
  'Not found in this reference. This does not mean that no such rule exists.';

const view = (entry: CorpusEntry, projectEmirate: EmirateCode | null): RegulationEntry => ({
  id: entry.id,
  jurisdiction: entry.jurisdiction,
  otherEmirate: entry.jurisdiction !== 'federal' && entry.jurisdiction !== projectEmirate,
  authorities: [...entry.authorities],
  topic: entry.topic,
  title: entry.title,
  statement: entry.statement,
  mark: entry.mark,
  markNotes: [...entry.markNotes],
  notice: entry.notice,
  sources: [...entry.sources],
  sourceFrom: entry.sourceFrom,
  readOn: entry.readOn,
  updates: [...entry.updates],
  namedBy: [...entry.namedBy],
  ruleKeys: [...entry.ruleKeys],
});

export class RegulationsService {
  constructor(
    private readonly corpus: CodeCorpusPort,
    private readonly emirates: ProjectEmirateSource,
  ) {}

  async search(
    tenantId: string,
    projectId: string,
    query: SearchRegulationsQuery,
  ): Promise<RegulationSearch> {
    const projectEmirate = await this.emirates.emirateOf(tenantId, projectId);
    const limit = query.limit ?? DEFAULT_RESULTS;
    const found = this.corpus.search({
      text: query.q,
      projectEmirate,
      emirate: query.emirate,
      topic: query.topic,
      authority: query.authority,
      limit,
    });
    return {
      outcome: found.outcome,
      message: found.outcome === 'found' ? FOUND_MESSAGE : NOT_IN_REFERENCE_MESSAGE,
      projectEmirate,
      emirates: [...found.emirates],
      corpusVersion: this.corpus.version,
      data: found.results.map(({ entry }) => view(entry, projectEmirate)),
      page: { limit, nextCursor: null },
    };
  }

  /** `undefined`: the reference has no entry with that id. */
  async entry(
    tenantId: string,
    projectId: string,
    entryId: string,
  ): Promise<RegulationEntry | undefined> {
    const entry = this.corpus.entry(entryId);
    if (!entry) return undefined;
    return view(entry, await this.emirates.emirateOf(tenantId, projectId));
  }
}
