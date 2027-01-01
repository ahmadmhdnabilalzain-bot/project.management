/**
 * What may be said about a rule (the checker of ADR-0008 H2 for the assistant and the hints).
 * The world is closed: a drafted answer holds sentences this file knows, and quotations that are,
 * word for word, whole sentences of one supplied entry. Everything else is refused. The codes
 * only say why.
 */
import type { EmirateCode } from '@pm/rules';
import { authoritiesIn } from './authorities.js';
import type { CodeCorpusPort, CorpusEntry } from './corpus.js';
import { type EmirateStanding, standingOf } from './jurisdiction.js';
import { plainClaim, segmentsOf } from './segments.js';
import { clausesIn, datesIn, latinDigits, quantitiesIn } from './quantities.js';
import { emiratesNamed } from './words.js';

export type RefusalCode =
  | 'EMPTY'
  | 'NO_ENTRY'
  | 'MORE_THAN_ONE_ENTRY'
  | 'ID_NOT_SUPPLIED'
  | 'UNKNOWN_ENTRY'
  | 'WRONG_EMIRATE'
  | 'NUMBER_NOT_IN_ENTRY'
  | 'UNIT_NOT_IN_ENTRY'
  | 'DATE_NOT_IN_ENTRY'
  | 'CLAUSE_NOT_IN_ENTRY'
  | 'AUTHORITY_NOT_IN_ENTRY'
  | 'NOT_THE_ENTRY_WORDS';

export interface Refusal {
  readonly code: RefusalCode;
  readonly text: string;
}

export interface CheckRequest {
  readonly answer: string;
  /** The entries the run was given. */
  readonly suppliedIds: readonly string[];
  readonly projectEmirate: EmirateCode | null;
  /** Other emirates the person asked about. */
  readonly askedEmirates?: readonly EmirateCode[];
}

/** What is shown with a quotation, filled by our code from the reference. */
export interface Citation extends EmirateStanding {
  readonly id: string;
  readonly mark: CorpusEntry['mark'];
  readonly markNotes: readonly string[];
  readonly notice: CorpusEntry['notice'];
  readonly noticeAr: CorpusEntry['noticeAr'];
  readonly sources: readonly string[];
  readonly readOn: string;
  readonly updates: readonly string[];
}

export interface CheckResult {
  readonly accepted: boolean;
  readonly refusals: readonly Refusal[];
  readonly citations: readonly Citation[];
}

/** The only sentences of an answer that are not quotations. */
export const FRAME_SENTENCES: readonly string[] = [
  'The reference says:',
  'Not found in this reference.',
  'Not confirmed at the source.',
  'This rule is of another emirate than the project.',
  'يقول المرجع:',
  'لم يرد في هذا المرجع.',
  'لم يتم التأكد منه من المصدر.',
  'هذا النص من إمارة أخرى غير إمارة المشروع.',
];

const bare = (text: string): string => text.replace(/[.\s]+$/, '');

/** A clause reference such as "(3.4.1)" or "(Art. 5)" in front of a sentence. */
const CLAUSE_IN_FRONT = /^\((?:\d[\d.\-–, ]*|(?:Art|cl)\.?[^)]*|[A-Z]\.\d[\d.]*)\)\s*/;

/** Whether the claim is one of these segments or several that follow each other. */
function isRunOf(wanted: string, segments: readonly string[]): boolean {
  return segments.some((first, from) => {
    // The clause reference in front of a sentence may be left out; nothing else may.
    return [first, first.replace(CLAUSE_IN_FRONT, '')].some((start) => {
      let run = start;
      for (let next = from + 1; bare(run).length <= wanted.length; next += 1) {
        if (bare(run) === wanted) return true;
        if (next >= segments.length) return false;
        run = `${run} ${segments[next] ?? ''}`;
      }
      return false;
    });
  });
}

/** Without the entry's tags and links, or with each of them exactly where the entry has it. */
const isQuotation = (claim: string, entry: CorpusEntry): boolean =>
  [false, true].some((keepTokens) =>
    isRunOf(bare(claim), segmentsOf(entry.statement, entry.id, { keepTokens })),
  );

function reasons(claim: string, entry: CorpusEntry): RefusalCode[] {
  const statement = latinDigits(entry.statement);
  const lacks = (found: readonly string[], inEntry: readonly string[]): boolean =>
    found.some((item) => !inEntry.includes(item));
  const values = quantitiesIn(statement);
  const claimed = quantitiesIn(claim);
  const codes: RefusalCode[] = [];
  if (claimed.some((c) => !values.some((v) => v.value === c.value))) {
    codes.push('NUMBER_NOT_IN_ENTRY');
  } else if (claimed.some((c) => !values.some((v) => v.value === c.value && v.unit === c.unit))) {
    codes.push('UNIT_NOT_IN_ENTRY');
  }
  if (lacks(datesIn(claim), datesIn(statement))) codes.push('DATE_NOT_IN_ENTRY');
  if (lacks(clausesIn(claim), clausesIn(statement))) codes.push('CLAUSE_NOT_IN_ENTRY');
  const named = authoritiesIn([...entry.section, statement].join('\n'));
  if (lacks(authoritiesIn(claim), named)) codes.push('AUTHORITY_NOT_IN_ENTRY');
  if (emiratesNamed(claim).emirates.some((emirate) => emirate !== entry.jurisdiction)) {
    codes.push('WRONG_EMIRATE');
  }
  return codes.length > 0 ? codes : ['NOT_THE_ENTRY_WORDS'];
}

/** The frame sentences in front of a claim are taken off; what is left has to be a quotation. */
function withoutFrames(text: string): string {
  let rest = plainClaim(text);
  for (;;) {
    const frame = FRAME_SENTENCES.find((sentence) => rest.startsWith(sentence));
    if (frame === undefined) return rest;
    rest = rest.slice(frame.length).trim();
  }
}

const CITED = /\[((?:FED|AUH|AD|DXB|SHJ|AJM|UAQ|RAK|FUJ)(?:-[A-Z0-9]+)*-\d+)\]/g;

/** One line: claims, each followed by the id of its entry. */
function claimsOf(line: string): { claim: string; ids: string[] }[] {
  const claims: { claim: string; ids: string[] }[] = [];
  let from = 0;
  for (const match of line.matchAll(CITED)) {
    const claim = line.slice(from, match.index);
    const last = claims.at(-1);
    const id = match[1] ?? '';
    if (last && /^[\s,.;]*$/.test(claim)) last.ids.push(id);
    else claims.push({ claim, ids: [id] });
    from = match.index + match[0].length;
  }
  const tail = line.slice(from);
  if (!/^[\s.]*$/.test(tail)) claims.push({ claim: tail, ids: [] });
  return claims;
}

export function checkAnswer(corpus: CodeCorpusPort, request: CheckRequest): CheckResult {
  const refusals: Refusal[] = [];
  const citations = new Map<string, Citation>();
  const allowed = [request.projectEmirate, ...(request.askedEmirates ?? [])];
  const lines = request.answer.split('\n').filter((line) => line.trim() !== '');
  if (lines.length === 0) refusals.push({ code: 'EMPTY', text: '' });

  for (const { claim, ids } of lines.flatMap(claimsOf)) {
    const refuse = (code: RefusalCode): void => void refusals.push({ code, text: claim.trim() });
    const words = withoutFrames(claim);
    const [id, ...more] = ids;
    if (id === undefined) {
      if (words !== '') refuse('NO_ENTRY');
      continue;
    }
    if (more.length > 0) refuse('MORE_THAN_ONE_ENTRY');
    if (!request.suppliedIds.includes(id)) refuse('ID_NOT_SUPPLIED');
    const entry = corpus.entry(id);
    if (!entry) {
      refuse('UNKNOWN_ENTRY');
      continue;
    }
    if (entry.jurisdiction !== 'federal' && !allowed.includes(entry.jurisdiction)) {
      refuse('WRONG_EMIRATE');
    }
    if (words === '') refuse('NOT_THE_ENTRY_WORDS');
    else if (!isQuotation(words, entry)) reasons(words, entry).forEach(refuse);
    citations.set(id, {
      id,
      mark: entry.mark,
      markNotes: entry.markNotes,
      notice: entry.notice,
      noticeAr: entry.noticeAr,
      sources: entry.sources,
      readOn: entry.readOn,
      updates: entry.updates,
      ...standingOf(entry.jurisdiction, request.projectEmirate),
    });
  }
  const accepted = refusals.length === 0;
  return { accepted, refusals, citations: accepted ? [...citations.values()] : [] };
}
