/**
 * A scripted model: a question pattern names the tools to call, and every record they return is
 * cited. It needs no key and costs nothing, so tests and the demo are repeatable.
 */
import { z } from 'zod';
import type {
  AssistantModelPort,
  ModelMessage,
  ModelPricing,
  ModelReply,
  ModelRequest,
} from './model.port.js';

export interface FakeRule {
  readonly match: RegExp;
  readonly calls: readonly { readonly name: string; readonly args?: unknown }[];
}

const envelopeShape = z.object({
  records: z.array(z.object({ recordType: z.string(), recordId: z.string() })).default([]),
});

const NO_USAGE = { inputTokens: 0, outputTokens: 0 };
const say = (text: string): ModelReply => ({ text, toolCalls: [], usage: NO_USAGE, stop: 'end' });

function citationsOf(messages: readonly ModelMessage[]): string {
  return messages
    .flatMap((message) => (message.role === 'tool' ? message.results : []))
    .flatMap((result) => envelopeShape.parse(JSON.parse(result.content)).records)
    .map((record) => `[[rec:${record.recordType}:${record.recordId}]]`)
    .join('\n');
}

export class FakeModelAdapter implements AssistantModelPort {
  readonly modelId = 'fake';

  constructor(
    private readonly rules: readonly FakeRule[],
    readonly pricing: ModelPricing = { input: 0, output: 0 },
  ) {}

  complete({ messages }: ModelRequest): Promise<ModelReply> {
    const asked = messages.findLast((message) => message.role === 'user');
    const rule = this.rules.find(({ match }) => {
      // A global or sticky pattern remembers where it stopped last time.
      match.lastIndex = 0;
      return match.test(asked?.text ?? '');
    });
    if (!rule) return Promise.resolve(say('[[decline:not_available]]'));
    if (messages.some((message) => message.role === 'tool')) {
      return Promise.resolve(say(citationsOf(messages)));
    }
    const toolCalls = rule.calls.map((call, index) => ({
      id: `call-${index}`,
      name: call.name,
      args: call.args ?? {},
    }));
    return Promise.resolve({ text: '', toolCalls, usage: NO_USAGE, stop: 'tool_use' });
  }
}
