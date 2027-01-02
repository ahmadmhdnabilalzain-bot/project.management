/**
 * Takes personal data out of everything that leaves for an outside model, and puts it back into
 * the reply, which stays here. It wraps the port, so no path to the model goes round it.
 *
 * It finds contact details, identity numbers and amounts of money by their shape, and people by
 * the names the installation holds. A person it holds no account for, named in free text, is not found.
 */
import { findPersonalData, isLongFigure, namesCurrency } from './find-personal-data.js';
import type { AssistantModelPort, ModelMessage, ModelReply, ModelRequest } from './model.port.js';
import { type NameIndex, nameIndex } from './name-index.js';

/** The keys and strings of a value, decomposed as they are matched. */
function wordsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value.normalize('NFD')];
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, item]) => [key, ...wordsIn(item)]);
}

class Vault {
  private readonly placeholders = new Map<string, string>();
  private readonly originals = new Map<string, string>();
  private readonly names: NameIndex;

  constructor(personNames: readonly string[]) {
    this.names = nameIndex(personNames);
  }

  hide(text: string, besideMoney = false): string {
    // Decomposed to be matched (see the name index), composed again to be sent.
    const read = text.normalize('NFD');
    let done = '';
    let from = 0;
    const money = besideMoney || namesCurrency(read);
    for (const { start, end, kind } of findPersonalData(read, this.names, money)) {
      done += read.slice(from, start) + this.placeholderOf(read.slice(start, end), kind);
      from = end;
    }
    return (done + read.slice(from)).normalize('NFC');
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
    return JSON.stringify(this.hideValue(value));
  }

  /**
   * One record or one set of arguments is read as one text: a currency named in any of it, a key
   * included, hides the long figures of all of it, those written as numbers too.
   */
  hideValue(value: unknown): unknown {
    const money = namesCurrency(wordsIn(value).join('\n'));
    return this.map(
      value,
      (text) => this.hide(text, money),
      (number) =>
        money && isLongFigure(String(Math.trunc(number)))
          ? this.placeholderOf(String(number), 'amount')
          : number,
    );
  }

  show(text: string): string {
    return text.replace(
      /⟨[a-z-]+-\d+⟩/g,
      (token) => this.originals.get(token)?.normalize('NFC') ?? token,
    );
  }

  /** Every string and number in a value, so the shape of tool arguments stays. */
  map(
    value: unknown,
    change: (text: string) => string,
    changeNumber: (number: number) => unknown = (number) => number,
  ): unknown {
    if (typeof value === 'string') return change(value);
    if (typeof value === 'number') return changeNumber(value);
    if (Array.isArray(value)) return value.map((item) => this.map(item, change, changeNumber));
    if (typeof value !== 'object' || value === null) return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, this.map(item, change, changeNumber)]),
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
    toolCalls: message.toolCalls.map((call) => ({ ...call, args: vault.hideValue(call.args) })),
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
