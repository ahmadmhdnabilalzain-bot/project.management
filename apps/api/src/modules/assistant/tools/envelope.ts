/**
 * The data envelope (design §5.2): what a tool returns to the model. Text is made safe and capped
 * here, once, for the model and for the answer alike.
 */
import { ASSISTANT_LIMITS } from '@pm/contracts';
import { safeText } from '../answer/text-safety.js';
import {
  DATA_CLASSES,
  type ToolReading,
  type ToolRecord,
} from '../../../platform/assistant-tools/tool.js';

export interface SafeReading {
  readonly scope: ToolReading['scope'];
  readonly records: readonly ToolRecord[];
  readonly more: boolean;
  /** Records above the tenant's class ceiling. */
  readonly withheld: number;
}

const safeRecord = (record: ToolRecord): ToolRecord => ({
  ...record,
  ref: safeText(record.ref, ASSISTANT_LIMITS.titleCharacters),
  title:
    record.title === undefined
      ? undefined
      : safeText(record.title, ASSISTANT_LIMITS.titleCharacters),
  status:
    record.status === undefined
      ? undefined
      : safeText(record.status, ASSISTANT_LIMITS.titleCharacters),
  facts: record.facts?.map(({ label, value }) => ({
    label,
    value: safeText(value, ASSISTANT_LIMITS.longTextCharacters),
  })),
});

/** Applies the class ceiling and the row cap, and cleans the text of what is left. */
export function guardReading(reading: ToolReading, maxClass: 'S1' | 'S2'): SafeReading {
  const ceiling = DATA_CLASSES.indexOf(maxClass);
  // A class that is not on the list has the index -1 and is withheld.
  const allowed = reading.records.filter((record) => {
    const rank = DATA_CLASSES.indexOf(record.dataClass);
    return rank >= 0 && rank <= ceiling;
  });
  return {
    scope: reading.scope,
    records: allowed.slice(0, ASSISTANT_LIMITS.rowsPerToolCall).map(safeRecord),
    more: reading.more || allowed.length > ASSISTANT_LIMITS.rowsPerToolCall,
    withheld: reading.records.length - allowed.length,
  };
}

/** The records the model may see, as many as fit into the size limit of one result. */
export function envelopeOf(
  tool: string,
  reading: SafeReading,
  asOf: Date,
): { readonly content: string; readonly shown: readonly ToolRecord[] } {
  const shown = [...reading.records];
  const write = (): string =>
    JSON.stringify({
      tool,
      asOf: asOf.toISOString(),
      scope: reading.scope.en,
      truncated: reading.more || shown.length < reading.records.length,
      withheld: reading.withheld,
      records: shown.map(({ dataClass: _class, path: _path, facts, ...record }) => ({
        ...record,
        facts: facts?.map(({ label, value }) => ({ label: label.en, value })),
      })),
    });
  let content = write();
  while (content.length > ASSISTANT_LIMITS.toolResultCharacters && shown.length > 0) {
    shown.pop();
    content = write();
  }
  return { content, shown };
}
