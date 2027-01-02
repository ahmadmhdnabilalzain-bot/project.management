/** How messages are kept and laid out: merging what arrives, and the rows of a thread. */
import { CHAT_EDIT_WINDOW_MINUTES, type ChatHiddenPeriod, type ChatMessage } from '@pm/contracts';
import { DEFAULT_TIME_ZONE } from '../../i18n/format';

/** Messages of one writer this close together are read as one turn. */
const TURN_MS = 5 * 60_000;

/** The newer state of each message, in the order they were written. */
export function mergeMessages<M extends Pick<ChatMessage, 'id' | 'seq' | 'changeNo'>>(
  held: readonly M[],
  incoming: readonly M[],
): M[] {
  const byId = new Map(held.map((message) => [message.id, message]));
  for (const message of incoming) {
    const known = byId.get(message.id);
    if (known === undefined || known.changeNo <= message.changeNo) byId.set(message.id, message);
  }
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

/** The change number to ask on from. */
export const syncedTo = (messages: readonly Pick<ChatMessage, 'changeNo'>[]): number =>
  messages.reduce((last, message) => Math.max(last, message.changeNo), 0);

export type ThreadRow =
  | { readonly kind: 'day'; readonly key: string; readonly at: string }
  | { readonly kind: 'hidden'; readonly key: string; readonly period: ChatHiddenPeriod }
  | { readonly kind: 'new'; readonly key: string }
  | {
      readonly kind: 'message';
      readonly key: string;
      readonly message: ChatMessage;
      /** The first of a turn carries the writer's name. */
      readonly startsTurn: boolean;
    };

// The site's day, not the viewer's machine's (Standards: all dates in UAE time).
const siteDay = new Intl.DateTimeFormat('en-CA', { timeZone: DEFAULT_TIME_ZONE });
const dayOf = (instant: string): string => siteDay.format(new Date(instant));

export interface ThreadLayout {
  readonly hidden: readonly ChatHiddenPeriod[];
  /** What was read when the conversation was opened; `null` marks nothing as new. */
  readonly readTo: number | null;
  readonly ownUserId: string | null;
  readonly hasOlder: boolean;
}

/** The messages with the day, what is kept back, and where the unread ones begin. */
export function threadRows(
  messages: readonly ChatMessage[],
  { hidden, readTo, ownUserId, hasOlder }: ThreadLayout,
): ThreadRow[] {
  const rows: ThreadRow[] = [];
  const pending = [...hidden];
  let day = '';
  let previous: ChatMessage | undefined;
  let hasMarkedNew = false;
  const keepBack = (period: ChatHiddenPeriod) => {
    rows.push({ kind: 'hidden', key: `hidden-${String(period.beforeSeq)}`, period });
    previous = undefined;
  };
  for (const message of messages) {
    while (pending[0] !== undefined && pending[0].beforeSeq <= message.seq) {
      const period = pending.shift();
      // While older messages are not loaded, a stretch before them is not yet in view.
      if (period !== undefined && (previous !== undefined || !hasOlder)) keepBack(period);
    }
    if (dayOf(message.createdAt) !== day) {
      day = dayOf(message.createdAt);
      rows.push({ kind: 'day', key: `day-${day}`, at: message.createdAt });
      previous = undefined;
    }
    if (
      !hasMarkedNew &&
      readTo !== null &&
      message.seq > readTo &&
      message.senderUserId !== ownUserId
    ) {
      hasMarkedNew = true;
      rows.push({ kind: 'new', key: 'new' });
      previous = undefined;
    }
    const startsTurn =
      previous?.senderUserId !== message.senderUserId ||
      Date.parse(message.createdAt) - Date.parse(previous.createdAt) > TURN_MS;
    rows.push({ kind: 'message', key: message.id, message, startsTurn });
    previous = message;
  }
  // A stretch with nothing shown after it: the company has only just come.
  pending.forEach(keepBack);
  return rows;
}

/** The server decides; this only stops offering what it would refuse. */
export const mayStillChange = (message: ChatMessage, now: number): boolean =>
  message.body !== null && now - Date.parse(message.createdAt) < CHAT_EDIT_WINDOW_MINUTES * 60_000;
