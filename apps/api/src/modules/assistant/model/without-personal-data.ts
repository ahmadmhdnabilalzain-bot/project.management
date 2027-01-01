/**
 * Takes personal data out of everything that leaves for an outside model, and puts it back into
 * the reply, which stays here. It wraps the port, so no path to the model goes round it.
 *
 * It finds contact details and identity numbers by their shape, and people by the names the
 * installation holds. A person it holds no account for, named in free text, is not found.
 */
import type { AssistantModelPort, ModelMessage, ModelReply, ModelRequest } from './model.port.js';
import { namePatterns } from './person-names.pattern.js';

const DIGIT = '\\p{Nd}';
/** Ids of records are matched first and kept, so that no later rule can cut into one. */
const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';

/** Any short run of what people put between the digits: spaces, dashes, brackets, dots, slashes. */
const GAP = '[\\p{Zs}\\p{Pd}\\t.()/]{0,3}';
const NEXT = `(?:${GAP}(?!${UUID})${DIGIT})`;
const digits = (count: number): string => `${NEXT}{${String(count)}}`;
/**
 * A phone number takes every digit that follows: cut off at a length, it would take the start of
 * the number beside it and leave the rest. Too much hidden is put back; too little is sent.
 */
const PHONE_REST = `${NEXT}{7,}`;
/** Not the middle of a word, of a longer number or of a reference. */
const NUMBER_START = '(?<![\\p{L}\\p{N}])(?<!\\p{N}[.,\\-])';

const SHAPES: readonly (readonly [kind: string, pattern: string])[] = [
  ['email', '[\\p{L}\\p{M}\\p{N}._%+\\-]+@[\\p{L}\\p{M}\\p{N}.\\-]+\\.\\p{L}{2,}'],
  ['iban', `AE${GAP}${DIGIT}{2}${digits(19)}`],
  ['phone', `(?:\\+|(?<!${DIGIT})00)${PHONE_REST}`],
  ['emirates-id', `(?:784|٧٨٤)${digits(12)}`],
  ['phone', `${NUMBER_START}(?:[0٠]|971|٩٧١)${PHONE_REST}`],
  [
    'passport',
    '(?<=(?:passport|جواز(?: السفر)?)(?: no\\.?| number| رقم)?[ :#]{0,3})[A-Z]{0,2}\\d{6,9}',
  ],
];

class Vault {
  private readonly placeholders = new Map<string, string>();
  private readonly originals = new Map<string, string>();
  private readonly pattern: RegExp;
  private readonly kinds: readonly string[];
  private readonly shortNames: RegExp | undefined;

  constructor(personNames: readonly string[]) {
    const { any, asWritten } = namePatterns(personNames);
    const rules = any === undefined ? SHAPES : [...SHAPES, ['person', any] as const];
    this.kinds = rules.map(([kind]) => kind);
    const alternatives = rules.map(([, pattern]) => `(${pattern})`).join('|');
    this.pattern = new RegExp(`(${UUID})|${alternatives}`, 'giu');
    // A placeholder is matched first and kept: "id" is also a word inside one.
    this.shortNames =
      asWritten === undefined
        ? undefined
        : new RegExp(`(⟨[a-z-]+-\\d+⟩|${UUID})|${asWritten}`, 'gu');
  }

  hide(text: string): string {
    // Decomposed to be matched (see the name patterns), composed again to be sent.
    const hidden = text
      .normalize('NFD')
      .replace(this.pattern, (found: string, ...groups: unknown[]) => {
        if (groups[0] !== undefined) return found;
        const index = this.kinds.findIndex((_kind, at) => groups[at + 1] !== undefined);
        return this.placeholderOf(found, this.kinds[index] ?? 'data');
      });
    const done =
      this.shortNames === undefined
        ? hidden
        : hidden.replace(this.shortNames, (found: string, kept?: string) =>
            kept === undefined ? this.placeholderOf(found, 'person') : found,
          );
    return done.normalize('NFC');
  }

  /**
   * A tool result is JSON. Its strings are read and not its text: written out, a line break is the
   * letter "n" in front of the next word, and a name or a number after it would be missed.
   */
  hideResult(content: string): string {
    let value: unknown;
    try {
      value = JSON.parse(content);
    } catch {
      return this.hide(content);
    }
    return JSON.stringify(this.map(value, (text) => this.hide(text)));
  }

  show(text: string): string {
    return text.replace(
      /⟨[a-z-]+-\d+⟩/g,
      (token) => this.originals.get(token)?.normalize('NFC') ?? token,
    );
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
      results: message.results.map(({ callId, content }) => ({
        callId,
        content: vault.hideResult(content),
      })),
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
