/**
 * Takes personal data out of everything that leaves for an outside model, and puts it back into
 * the reply, which stays here. It wraps the port, so no path to the model goes round it.
 *
 * It finds contact details, identity numbers and amounts of money by their shape, and people by
 * the names the installation holds. A person it holds no account for, named in free text, is not found.
 */
import type { AssistantModelPort, ModelMessage, ModelReply, ModelRequest } from './model.port.js';
import { type NameIndex, nameIndex } from './name-index.js';
import { SHAPE_PASSES, UUID } from './text-shapes.js';

/** What is already out, and record ids: no name is looked for inside them. */
const KEPT = new RegExp(`(⟨[a-z-]+-\\d+⟩|${UUID})`, 'iu');

/**
 * Direction and joining characters are invisible and would cut a number or an address in two, so
 * they leave the words that hold one. Elsewhere they stay, where they may part two words.
 */
const joinedUp = (text: string): string =>
  text
    .split(/(\s+)/)
    .map((word) => (/[@\p{Nd}]/u.test(word) ? word.replace(/\p{Cf}/gu, '') : word))
    .join('');

class Vault {
  private readonly placeholders = new Map<string, string>();
  private readonly originals = new Map<string, string>();
  private readonly passes: readonly { readonly kinds: string[]; readonly pattern: RegExp }[];
  private readonly names: NameIndex;

  constructor(personNames: readonly string[]) {
    this.passes = SHAPE_PASSES.map((shapes) => ({
      kinds: shapes.map(([kind]) => kind),
      pattern: new RegExp(
        `(⟨[a-z-]+-\\d+⟩|${UUID})|${shapes.map(([, pattern]) => `(${pattern})`).join('|')}`,
        'giu',
      ),
    }));
    this.names = nameIndex(personNames);
  }

  hide(text: string): string {
    // Decomposed to be matched (see the name index), composed again to be sent.
    const shaped = this.passes.reduce(
      (rest, { kinds, pattern }) =>
        rest.replace(pattern, (found: string, ...groups: unknown[]) => {
          if (groups[0] !== undefined) return found;
          const at = kinds.findIndex((_kind, index) => groups[index + 1] !== undefined);
          return this.placeholderOf(found, kinds[at] ?? 'data');
        }),
      joinedUp(text.normalize('NFD')),
    );
    // The parts at odd places are the kept ones.
    return shaped
      .split(new RegExp(KEPT, 'giu'))
      .map((part, at) => (at % 2 === 1 ? part : this.hideNames(part)))
      .join('')
      .normalize('NFC');
  }

  private hideNames(text: string): string {
    let done = '';
    let from = 0;
    for (const { start, end } of this.names.find(text)) {
      done += text.slice(from, start) + this.placeholderOf(text.slice(start, end), 'person');
      from = end;
    }
    return done + text.slice(from);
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
