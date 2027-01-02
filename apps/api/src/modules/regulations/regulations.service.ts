import {
  type CodeCorpusPort,
  type CorpusEntry,
  DEFAULT_RESULTS,
  EMIRATE_NOT_RECORDED,
  EMIRATE_NOT_RECORDED_AR,
  NOT_CONFIRMED,
  NOT_CONFIRMED_AR,
  standingOf,
} from '@pm/regulations';
import type { EmirateCode } from '@pm/rules';
import type {
  RegulationEntry,
  RegulationSearch,
  SearchRegulationsQuery,
} from './regulations.contract.js';
import type { ProjectEmirateSource } from './project-emirate.js';

export const FOUND_MESSAGE = {
  en: 'Entries of the reference that hold the words of the question. Read each before relying on it.',
  ar: 'وجدنا لكم نصوصاً في المرجع تتضمن كلمات سؤالكم. يرجى قراءة كل نص قبل الاعتماد عليه.',
};
export const NOT_IN_REFERENCE_MESSAGE = {
  en: 'Not found in this reference. This does not mean that no such rule exists.',
  ar: 'لم نجد ذلك في هذا المرجع. وهذا لا يعني عدم وجود قاعدة في هذا الشأن، فيرجى مراجعة الجهة المختصة.',
};
const NO_EMIRATE = {
  en: 'The emirate of this project is not recorded, so only federal rules were searched. Name the emirate in the question.',
  ar: 'إمارة هذا المشروع غير مسجلة، لذلك بحثنا في القوانين الاتحادية فقط. يرجى ذكر الإمارة في سؤالكم.',
};
const NO_LINK = {
  en: 'The reference names no link for this entry.',
  ar: 'لا يذكر المرجع رابطاً لهذا النص.',
};
const OTHER_EMIRATE = {
  en: 'What the rules of another emirate say: not a rule of this project.',
  ar: 'هذا ما تنص عليه قواعد إمارة أخرى، وليس من قواعد مشروعكم.',
};

const view = (entry: CorpusEntry, projectEmirate: EmirateCode | null): RegulationEntry => {
  const { otherEmirate, emirateNotRecorded } = standingOf(entry.jurisdiction, projectEmirate);
  return {
    id: entry.id,
    jurisdiction: entry.jurisdiction,
    otherEmirate,
    authorities: [...entry.authorities],
    topic: entry.topic,
    title: entry.title,
    statement: entry.statement,
    mark: entry.mark,
    markNotes: [...entry.markNotes],
    notices: [
      ...(entry.notice ? [{ en: NOT_CONFIRMED, ar: NOT_CONFIRMED_AR }] : []),
      ...(entry.sources.length === 0 ? [NO_LINK] : []),
      ...(otherEmirate ? [OTHER_EMIRATE] : []),
      ...(emirateNotRecorded ? [{ en: EMIRATE_NOT_RECORDED, ar: EMIRATE_NOT_RECORDED_AR }] : []),
    ],
    sources: [...entry.sources],
    sourceFrom: entry.sourceFrom,
    readOn: entry.readOn,
    updates: [...entry.updates],
    namedBy: [...entry.namedBy],
    ruleKeys: [...entry.ruleKeys],
  };
};

/** The answer's own words; a project without an emirate is told which part was not searched. */
function messageFor(
  outcome: RegulationSearch['outcome'],
  emirateMissing: boolean,
): RegulationSearch['message'] {
  const said = outcome === 'found' ? FOUND_MESSAGE : NOT_IN_REFERENCE_MESSAGE;
  if (!emirateMissing) return said;
  return { en: `${said.en} ${NO_EMIRATE.en}`, ar: `${said.ar} ${NO_EMIRATE.ar}` };
}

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
      message: messageFor(found.outcome, projectEmirate === null && found.emirates.length === 0),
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
