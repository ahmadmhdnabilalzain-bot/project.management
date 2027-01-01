/**
 * Takes personal data out of everything that leaves for an outside model, and puts it back into
 * the reply, which stays here. It wraps the port, so no path to the model goes round it.
 *
 * It finds contact details and identity numbers by their shape, and people by the names the
 * installation holds. A person it holds no account for, named in free text, is not found.
 */
import type { AssistantModelPort, ModelMessage, ModelReply, ModelRequest } from './model.port.js';

const DIGIT = '\\p{Nd}';
const GAP = '[ .\\-]?';
const digits = (least: number, most = least): string =>
  `(?:${GAP}${DIGIT}){${String(least)},${String(most)}}`;

/** Ids of records are matched first and kept, so that no later rule can cut into one. */
const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';

const SHAPES: readonly (readonly [kind: string, pattern: string])[] = [
  ['email', '[\\p{L}\\p{N}._%+\\-]+@[\\p{L}\\p{N}.\\-]+\\.\\p{L}{2,}'],
  ['iban', `AE${GAP}${DIGIT}{2}${digits(19)}`],
  ['emirates-id', `(?:784|٧٨٤)${digits(12)}`],
  ['phone', `(?:\\+|(?<!${DIGIT})00)${DIGIT}${digits(7, 13)}`],
  ['phone', `(?<![\\p{L}\\p{N}.,\\-])[0٠]${digits(8, 9)}(?![\\p{L}\\p{N}])`],
  [
    'passport',
    '(?<=(?:passport|جواز(?: السفر)?)(?: no\\.?| number| رقم)?[ :#]{0,3})[A-Z]{0,2}\\d{6,9}',
  ],
];

/** One-letter words that Arabic writes joined to the name after them. */
const ARABIC_JOINED = 'وفبلك';

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Full names first, then their parts, longest first: "Sara Haddad" before "Sara". */
function namePattern(personNames: readonly string[]): string | undefined {
  const words = personNames.flatMap((name) => {
    const full = name.trim();
    return [full, ...full.split(/\s+/)].filter((word) => word.length >= 3);
  });
  if (words.length === 0) return undefined;
  const longestFirst = [...new Set(words)].sort((a, b) => b.length - a.length).map(escaped);
  const before = `(?:(?<![\\p{L}\\p{N}])|(?<=(?<![\\p{L}])[${ARABIC_JOINED}])(?=\\p{Script=Arabic}))`;
  return `${before}(?:${longestFirst.join('|')})(?![\\p{L}\\p{N}])`;
}

class Vault {
  private readonly placeholders = new Map<string, string>();
  private readonly originals = new Map<string, string>();
  private readonly pattern: RegExp;
  private readonly kinds: readonly string[];

  constructor(personNames: readonly string[]) {
    const names = namePattern(personNames);
    const rules = names === undefined ? SHAPES : [...SHAPES, ['person', names] as const];
    this.kinds = rules.map(([kind]) => kind);
    const alternatives = rules.map(([, pattern]) => `(${pattern})`).join('|');
    this.pattern = new RegExp(`(${UUID})|${alternatives}`, 'giu');
  }

  hide(text: string): string {
    return text.replace(this.pattern, (found: string, ...groups: unknown[]) => {
      if (groups[0] !== undefined) return found;
      const index = this.kinds.findIndex((_kind, at) => groups[at + 1] !== undefined);
      return this.placeholderOf(found, this.kinds[index] ?? 'data');
    });
  }

  show(text: string): string {
    return text.replace(/⟨[a-z-]+-\d+⟩/g, (token) => this.originals.get(token) ?? token);
  }

  /** Every string in a value, so the shape of tool arguments stays. */
  map(value: unknown, change: (text: string) => string): unknown {
    if (typeof value === 'string') return change(value);
    if (Array.isArray(value)) return value.map((item) => this.map(item, change));
    if (typeof value !== 'object' || value === null) return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, this.map(item, change)]),
    );
  }

  private placeholderOf(original: string, kind: string): string {
    const known = this.placeholders.get(original);
    if (known !== undefined) return known;
    const placeholder = `⟨${kind}-${String(this.placeholders.size + 1)}⟩`;
    this.placeholders.set(original, placeholder);
    this.originals.set(placeholder, original);
    return placeholder;
  }
}

function hidden(message: ModelMessage, vault: Vault): ModelMessage {
  const hide = (text: string): string => vault.hide(text);
  if (message.role === 'user') return { role: 'user', text: hide(message.text) };
  if (message.role === 'tool') {
    return {
      role: 'tool',
      results: message.results.map(({ callId, content }) => ({ callId, content: hide(content) })),
    };
  }
  return {
    ...message,
    text: hide(message.text),
    toolCalls: message.toolCalls.map((call) => ({ ...call, args: vault.map(call.args, hide) })),
  };
}

export function withoutPersonalData(inner: AssistantModelPort): AssistantModelPort {
  return {
    modelId: inner.modelId,
    pricing: inner.pricing,
    complete: async (request: ModelRequest): Promise<ModelReply> => {
      // A new one each call: the messages only grow, so the same words get the same placeholder.
      const vault = new Vault(request.personNames);
      const messages = request.messages.map((message) => hidden(message, vault));
      const reply = await inner.complete({ ...request, messages, personNames: [] });
      const show = (text: string): string => vault.show(text);
      return {
        ...reply,
        text: show(reply.text),
        toolCalls: reply.toolCalls.map((call) => ({ ...call, args: vault.map(call.args, show) })),
      };
    },
  };
}
