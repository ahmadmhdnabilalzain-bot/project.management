/** What the issued minutes do to the actions that went live in the running meeting. */
import type { MeetingActionChangeField } from '@pm/contracts';

/** The companies an action is shared with. Another one means another action, never a moved grant. */
interface Parties {
  readonly assigneeOrgId: string;
  readonly forOrgId: string | null;
  readonly checkOrgId: string;
}

interface Line {
  readonly itemKey: string;
  readonly action: {
    readonly assignee: string;
    readonly forCompany: string | null;
    readonly checker: string;
  } | null;
}

export interface Reconciliation<Live> {
  /** By line key: the live action this line is, to be confirmed or changed. */
  readonly kept: ReadonlyMap<string, Live>;
  /** Live actions whose line is gone or now asks another company. */
  readonly dropped: readonly Live[];
}

const key = (itemKey: string): string => itemKey.toLowerCase();

export function reconcile<Live extends Parties & { readonly itemKey: string }>(
  live: readonly Live[],
  items: readonly Line[],
): Reconciliation<Live> {
  const lines = new Map(items.map((item) => [key(item.itemKey), item]));
  const kept = new Map<string, Live>();
  const dropped: Live[] = [];
  for (const action of live) {
    const line = lines.get(key(action.itemKey));
    const asked = line?.action;
    const same =
      asked?.assignee === action.assigneeOrgId &&
      asked.forCompany === action.forOrgId &&
      asked.checker === action.checkOrgId;
    if (line && same) kept.set(line.itemKey, action);
    else dropped.push(action);
  }
  return { kept, dropped };
}

/** What one field says, before or after. Two people of one name are still two people. */
export interface FieldValue {
  readonly value: string | null;
  readonly shown: string | null;
}

export function changesOf(
  before: Readonly<Record<MeetingActionChangeField, FieldValue>>,
  after: Readonly<Record<MeetingActionChangeField, FieldValue>>,
): { field: MeetingActionChangeField; from: string | null; to: string | null }[] {
  return (Object.keys(before) as MeetingActionChangeField[])
    .filter((field) => before[field].value !== after[field].value)
    .map((field) => ({ field, from: before[field].shown, to: after[field].shown }));
}
