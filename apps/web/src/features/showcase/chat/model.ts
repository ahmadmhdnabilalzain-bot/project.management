/**
 * Which conversations a company sees: those one of its people is a member of, and no other. The
 * data is checked by `scripts/check_demo_seed.py` for who may start a conversation (L-055) and
 * for the rule that a subcontractor has no login (L-061).
 */
import { DEFAULT_TIME_ZONE } from '../../../i18n/format';
import type { Words } from '../define-area';
import { dayFrom } from '../seed';
import type { Chat, ChatData, Message } from './data';

export interface Conversation {
  readonly id: string;
  readonly kind: 'record' | 'channel';
  readonly title: Words;
  /** `<collection>:<id>` of the record it is on; a channel has none. */
  readonly record: string | undefined;
  readonly members: readonly string[];
  readonly messages: readonly Message[];
}

const allOf = (chat: Chat): readonly Conversation[] => [
  ...chat.threads.map((thread): Conversation => ({
    id: thread.id,
    kind: 'record',
    title: { en: thread.title, ar: thread.title_ar },
    record: thread.record,
    members: thread.members,
    messages: thread.messages,
  })),
  ...chat.channels.map((channel): Conversation => ({
    id: channel.id,
    kind: 'channel',
    title: { en: channel.name, ar: channel.name_ar },
    record: undefined,
    members: channel.members,
    messages: channel.messages,
  })),
];

const sentAt = (message: Message) => `${message.sent_date} ${message.at}`;
export const lastMessage = (conversation: Conversation): Message | undefined =>
  conversation.messages.at(-1);

/** The moment in the UAE, written the way a message states when it was sent. */
export const presentIn = (now: Date): string =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: DEFAULT_TIME_ZONE,
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(now);

/** The developer and the lead consultant keep an office week; a site also works on Saturday. */
const OFFICE_WEEK = new Set(['developer', 'lead_consultant']);

function onWorkingDay(message: Message, hasOfficeWeek: boolean): Message {
  let { sent_day, sent_date } = message;
  for (;;) {
    const weekday = new Date(`${sent_date}T00:00:00Z`).getUTCDay();
    if (weekday !== 0 && !(weekday === 6 && hasOfficeWeek)) break;
    sent_day -= 1;
    sent_date = dayFrom(sent_date, -1);
  }
  return { ...message, sent_day, sent_date };
}

/**
 * The messages as they can have been sent by `now`: none on a day off and none later than the
 * present. The data counts days from today, so both depend on when the demo is opened. A message
 * never comes after the one that answers it: it is taken back to that one's moment.
 */
function sentBy(
  messages: readonly Message[],
  hasOfficeWeek: (author: string) => boolean,
  now: string,
): readonly Message[] {
  const moved: Message[] = [];
  for (const message of messages.toReversed()) {
    let own = onWorkingDay(message, hasOfficeWeek(message.author));
    const next = moved[0];
    if (next && sentAt(own) > sentAt(next)) {
      const { sent_day, sent_date, at } = next;
      own = { ...own, sent_day, sent_date, at };
    }
    moved.unshift(own);
  }
  return moved.filter((message) => sentAt(message) <= now);
}

/** The viewer's conversations, the latest first. */
export function conversationsFor(
  chat: Chat,
  parties: ChatData['parties'],
  companyId: string | undefined,
  now: Date,
): readonly Conversation[] {
  const own = new Set(parties.personas.filter((p) => p.company === companyId).map((p) => p.id));
  const officeCompanies = new Set(
    parties.companies.filter((c) => OFFICE_WEEK.has(c.party_type)).map((c) => c.id),
  );
  const officePeople = new Set(
    parties.personas.filter((p) => officeCompanies.has(p.company)).map((p) => p.id),
  );
  const present = presentIn(now);
  const latest = (c: Conversation) => {
    const message = lastMessage(c);
    return message ? sentAt(message) : '';
  };
  return allOf(chat)
    .filter((conversation) => conversation.members.some((member) => own.has(member)))
    .map((c) => ({ ...c, messages: sentBy(c.messages, (a) => officePeople.has(a), present) }))
    .sort((a, b) => latest(b).localeCompare(latest(a)));
}
