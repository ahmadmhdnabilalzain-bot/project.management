/**
 * Which conversations a company sees: those one of its people is a member of, and no other. The
 * data is checked by `scripts/check_demo_seed.py` for who may start a conversation (L-055) and
 * for the rule that a subcontractor has no login (L-061).
 */
import type { Words } from '../define-area';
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

/** The viewer's conversations, the latest first. */
export function conversationsFor(
  chat: Chat,
  people: ChatData['parties']['personas'],
  companyId: string | undefined,
): readonly Conversation[] {
  const own = new Set(people.filter((p) => p.company === companyId).map((p) => p.id));
  const latest = (c: Conversation) => {
    const message = lastMessage(c);
    return message ? sentAt(message) : '';
  };
  return allOf(chat)
    .filter((conversation) => conversation.members.some((member) => own.has(member)))
    .sort((a, b) => latest(b).localeCompare(latest(a)));
}
