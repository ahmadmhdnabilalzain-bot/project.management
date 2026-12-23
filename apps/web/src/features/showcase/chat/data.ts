/** The example conversations and the records they belong to, read once and checked. */
import chat from 'demo-seed:21-provisional-chat.yaml';
import parties from 'demo-seed:02-parties.yaml';
import documents from 'demo-seed:03-documents-submittals-rfis.yaml';
import operations from 'demo-seed:04-operations.yaml';
import money from 'demo-seed:05-money-and-permits.yaml';
import decisions from 'demo-seed:19-provisional-decisions.yaml';
import { z } from 'zod';
import { useSeed } from '../seed';

const messageSchema = z.object({
  id: z.string(),
  author: z.string(),
  sent_day: z.number(),
  sent_date: z.string(),
  at: z.string(),
  body: z.string(),
  attachments: z.array(z.string()).optional(),
  task: z.string().optional(),
});

const conversationFields = {
  id: z.string(),
  members: z.array(z.string()),
  messages: z.array(messageSchema).min(1),
};

const chatSchema = z.object({
  provisional_chat: z.object({
    threads: z.array(
      z.object({
        ...conversationFields,
        record: z.string(),
        title: z.string(),
        title_ar: z.string(),
      }),
    ),
    channels: z.array(z.object({ ...conversationFields, name: z.string(), name_ar: z.string() })),
  }),
});

const named = z.object({ id: z.string(), name: z.string() });
const partiesSchema = z.object({
  companies: z.array(named.extend({ party_type: z.string() })),
  personas: z.array(named.extend({ company: z.string() })),
});

const numbered = z.object({ id: z.string(), number: z.string(), title: z.string() });
const documentsSchema = z.object({
  documents: z.array(
    z.object({ id: z.string(), number: z.string().optional(), title: z.string() }),
  ),
  submittals: z.array(numbered.extend({ title_ar: z.string().optional() })),
  rfis: z.array(z.object({ id: z.string(), number: z.string(), subject: z.string() })),
});
const operationsSchema = z.object({
  inspections: z.array(numbered),
  blockers: z.array(z.object({ id: z.string(), title: z.string() })),
  meetings: z.array(numbered),
  actions: z.array(
    z.object({
      id: z.string(),
      code: z.string(),
      title: z.string(),
      title_ar: z.string().optional(),
      owner: z.string(),
      due_day: z.number(),
      due_date: z.string(),
      status: z.string(),
    }),
  ),
});
const moneySchema = z.object({
  permits: z.array(numbered),
  payments: z.array(z.object({ id: z.string(), period: z.string() })),
});
const decisionsSchema = z.object({
  provisional_decisions: z.object({
    decisions: z.array(z.object({ id: z.string(), ref: z.string(), title: z.string() })),
  }),
});

const parseChat = (value: unknown) => chatSchema.parse(value).provisional_chat;
const parseParties = (value: unknown) => partiesSchema.parse(value);
const parseDocuments = (value: unknown) => documentsSchema.parse(value);
const parseOperations = (value: unknown) => operationsSchema.parse(value);
const parseMoney = (value: unknown) => moneySchema.parse(value);
const parseDecisions = (value: unknown) => decisionsSchema.parse(value).provisional_decisions;

export function useChatData() {
  return {
    chat: useSeed(chat, parseChat),
    parties: useSeed(parties, parseParties),
    documents: useSeed(documents, parseDocuments),
    operations: useSeed(operations, parseOperations),
    money: useSeed(money, parseMoney),
    decisions: useSeed(decisions, parseDecisions),
  };
}

export type ChatData = ReturnType<typeof useChatData>;
export type Chat = ChatData['chat'];
export type Message = Chat['threads'][number]['messages'][number];
