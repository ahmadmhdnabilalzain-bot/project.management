/**
 * The only way the assistant reaches a model (ADR-0008 D1). The real adapter comes with M19-5a;
 * until then only the fake implements it.
 */
export interface ToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

export interface ToolCall {
  readonly id: string;
  readonly name: string;
  readonly args: unknown;
}

export type ModelMessage =
  | { readonly role: 'user'; readonly text: string }
  | { readonly role: 'assistant'; readonly text: string; readonly toolCalls: readonly ToolCall[] }
  /** Tool results are data, in their own channel: never part of the system prompt. */
  | {
      readonly role: 'tool';
      readonly results: readonly { readonly callId: string; readonly content: string }[];
    };

export interface ModelRequest {
  readonly system: string;
  readonly messages: readonly ModelMessage[];
  readonly tools: readonly ToolDefinition[];
  /** A tool choice is never forced (AS-14). */
  readonly toolChoice: 'auto' | 'none';
  readonly maxOutputTokens: number;
  readonly signal: AbortSignal;
}

export interface ModelUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface ModelReply {
  readonly text: string;
  readonly toolCalls: readonly ToolCall[];
  readonly usage: ModelUsage;
  readonly stop: 'end' | 'tool_use' | 'max_tokens' | 'refusal';
}

/** Micro-US-dollars per million tokens. */
export interface ModelPricing {
  readonly input: number;
  readonly output: number;
}

export interface AssistantModelPort {
  readonly modelId: string;
  readonly pricing: ModelPricing;
  complete(request: ModelRequest): Promise<ModelReply>;
}

export const costOf = (pricing: ModelPricing, usage: ModelUsage): number =>
  Math.ceil(
    (usage.inputTokens * pricing.input + usage.outputTokens * pricing.output) / 1_000_000,
  );

/** What an adapter throws for a failure of the provider. */
export class ModelUnavailableError extends Error {
  constructor(
    readonly reason: 'timeout' | 'provider_error' | 'invalid_output',
    options?: ErrorOptions,
  ) {
    super(`The model could not answer: ${reason}.`, options);
    this.name = 'ModelUnavailableError';
  }
}
