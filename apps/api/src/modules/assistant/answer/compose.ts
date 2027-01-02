/**
 * The answer of a turn (design §3.2 and §5.3, ledger L-078). Nothing the model wrote is shown: it
 * names records it was given and may pick one of the fixed refusals, and every line the user reads
 * is written here from the records themselves. What cannot be shown that way is "I do not know".
 */
import { recordKey, type ToolExecutor } from '../tools/tool-executor.js';
import type { Bilingual, ToolRecord } from '../../../platform/assistant-tools/tool.js';
import {
  DECLINES,
  type Decline,
  type NoticeCode,
  NOTICES,
  nothingRecorded,
  truncatedNotice,
  withheldNotice,
} from './sentences.js';

export type AnswerRecord = Omit<ToolRecord, 'dataClass'>;

export type AnswerPart =
  | { readonly kind: 'records'; readonly records: readonly AnswerRecord[] }
  | { readonly kind: 'nothing_recorded'; readonly text: Bilingual }
  | { readonly kind: 'notice'; readonly code: NoticeCode; readonly text: Bilingual };

export interface Answer {
  readonly parts: readonly AnswerPart[];
  readonly asOf: string;
  /** Records the model named that no tool returned: dropped, and counted. */
  readonly ungrounded: number;
}

export type AnswerSource = Pick<ToolExecutor, 'records' | 'readings' | 'failed'>;

const CITATION = /\[\[rec:([a-z_]+):([^\]\s]+)\]\]/g;
const DECLINE = /\[\[decline:([a-z_]+)\]\]/;

const notice = (code: keyof typeof NOTICES): AnswerPart => ({
  kind: 'notice',
  code,
  text: NOTICES[code],
});

function citedIn(draft: string, known: AnswerSource['records']) {
  const named = new Set(
    [...draft.matchAll(CITATION)].map(([, type, id]) => recordKey(type ?? '', id ?? '')),
  );
  const records = [...named].flatMap((key) => {
    const record = known.get(key);
    if (!record) return [];
    const { dataClass: _class, ...shown } = record;
    return [shown];
  });
  return { records, ungrounded: named.size - records.length };
}

const isEmpty = ({ records, more, withheld }: AnswerSource['readings'][number]): boolean =>
  records.length === 0 && !more && withheld === 0;

/** What the reads themselves have to say, whatever the model chose. */
function limitsOf({ readings, failed }: AnswerSource, asOf: Date): AnswerPart[] {
  const parts: AnswerPart[] = [];
  // A failed read could have been the one that held it: then nothing is claimed to be absent.
  if (!failed) {
    for (const reading of readings) {
      const { scope } = reading;
      if (isEmpty(reading)) {
        parts.push({ kind: 'nothing_recorded', text: nothingRecorded(scope, asOf) });
      }
    }
  }
  const withheld = readings.reduce((sum, reading) => sum + reading.withheld, 0);
  if (withheld > 0) {
    parts.push({ kind: 'notice', code: 'withheld', text: withheldNotice(withheld) });
  }
  for (const { records, more } of readings) {
    if (more) {
      parts.push({ kind: 'notice', code: 'truncated', text: truncatedNotice(records.length) });
    }
  }
  if (failed) parts.push(notice('could_not_read'));
  return parts;
}

export function composeAnswer(draft: string, source: AnswerSource, asOf: Date): Answer {
  const { records, ungrounded } = citedIn(draft, source.records);
  const declined = DECLINE.exec(draft)?.[1];
  const decline = DECLINES.find((code): code is Decline => code === declined);
  const limits = limitsOf(source, asOf);
  const parts: AnswerPart[] = [
    ...(records.length > 0 ? [{ kind: 'records', records } as const] : []),
    ...(decline ? [notice(decline)] : []),
    ...limits,
  ];
  // Rows that were read but not chosen are not an absence: then the answer is that we do not know.
  const answered = records.length > 0 || decline !== undefined;
  const explained =
    limits.some((part) => part.kind === 'nothing_recorded') && source.readings.every(isEmpty);
  if (!answered && !explained) parts.unshift(notice('dont_know'));
  return { parts, asOf: asOf.toISOString(), ungrounded };
}
