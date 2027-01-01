/**
 * One turn (design §3.1, §6.3): the budget is reserved, the model and the tools take turns within
 * fixed limits, and the answer is composed by our code. What was spent is always booked.
 */
import { ASSISTANT_LIMITS } from '@pm/contracts';
import { type Answer, composeAnswer } from '../answer/compose.js';
import type { AiBudgetService, BudgetTurn } from '../budget/budget.service.js';
import {
  type AssistantModelPort,
  costOf,
  type ModelMessage,
  type ModelReply,
  ModelUnavailableError,
  type ModelUsage,
} from '../model/model.port.js';
import { type ExecutorDependencies, ToolExecutor, type ToolTrace } from '../tools/tool-executor.js';
import { SYSTEM_PROMPT } from './system-prompt.js';

export type UnavailableReason =
  'refusal' | 'timeout' | 'budget' | 'provider_error' | 'invalid_output';

export type TurnResult = {
  readonly usage: ModelUsage;
  readonly costMicroUsd: number;
  readonly trace: readonly ToolTrace[];
} & (
  | { readonly status: 'done'; readonly answer: Answer }
  | { readonly status: 'unavailable'; readonly reason: UnavailableReason }
);

export interface TurnDependencies extends ExecutorDependencies {
  readonly model: AssistantModelPort;
  readonly budget: Pick<AiBudgetService, 'reserve' | 'settle' | 'release'>;
  /** Told of a provider failure, which the user only sees as "unavailable". */
  readonly onModelError: (error: ModelUnavailableError) => void;
  readonly turnTimeoutMs?: number;
  readonly modelCallTimeoutMs?: number;
}

interface Spent {
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
}

type Outcome = { readonly draft: string } | { readonly reason: UnavailableReason };

class Conversation {
  readonly spent: Spent = { inputTokens: 0, outputTokens: 0, costMicroUsd: 0 };
  private readonly messages: ModelMessage[];
  private readonly deadline: AbortSignal;

  constructor(
    private readonly deps: TurnDependencies,
    private readonly executor: ToolExecutor,
    question: string,
  ) {
    this.messages = [{ role: 'user', text: question }];
    this.deadline = AbortSignal.timeout(deps.turnTimeoutMs ?? ASSISTANT_LIMITS.turnTimeoutMs);
  }

  async run(): Promise<Outcome> {
    // One call per tool call at most, and one more to name the records.
    for (let round = 0; round <= ASSISTANT_LIMITS.toolCallsPerTurn; round += 1) {
      const reply = await this.ask();
      if (this.spent.costMicroUsd > ASSISTANT_LIMITS.reservationMicroUsd) {
        return { reason: 'budget' };
      }
      if (reply.stop === 'refusal') return { reason: 'refusal' };
      if (reply.toolCalls.length === 0) return { draft: reply.text };
      await this.runTools(reply);
    }
    return { reason: 'invalid_output' };
  }

  private async ask(): Promise<ModelReply> {
    const callTimeout = AbortSignal.timeout(
      this.deps.modelCallTimeoutMs ?? ASSISTANT_LIMITS.modelCallTimeoutMs,
    );
    const signal = AbortSignal.any([this.deadline, callTimeout]);
    const aborted = new Promise<never>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new ModelUnavailableError('timeout')), {
        once: true,
      });
    });
    if (signal.aborted) throw new ModelUnavailableError('timeout');
    const reply = await Promise.race([
      this.deps.model.complete({
        system: SYSTEM_PROMPT,
        messages: [...this.messages],
        tools: this.executor.definitions(),
        toolChoice: this.executor.exhausted ? 'none' : 'auto',
        maxOutputTokens: ASSISTANT_LIMITS.outputTokens,
        signal,
      }),
      aborted,
    ]);
    this.spent.inputTokens += reply.usage.inputTokens;
    this.spent.outputTokens += reply.usage.outputTokens;
    this.spent.costMicroUsd += costOf(this.deps.model.pricing, reply.usage);
    return reply;
  }

  private async runTools(reply: ModelReply): Promise<void> {
    const results: { callId: string; content: string }[] = [];
    for (const call of reply.toolCalls) {
      results.push({ callId: call.id, content: await this.executor.run(call) });
    }
    this.messages.push(
      { role: 'assistant', text: reply.text, toolCalls: reply.toolCalls },
      { role: 'tool', results },
    );
  }
}

/** Throws before any model call when the assistant is not enabled or the budget is used up. */
export async function runTurn(
  deps: TurnDependencies,
  turn: BudgetTurn,
  question: string,
): Promise<TurnResult> {
  await deps.budget.reserve(turn);
  const executor = new ToolExecutor(deps);
  const conversation = new Conversation(deps, executor, question);
  const { spent } = conversation;
  const result = (): Pick<TurnResult, 'usage' | 'costMicroUsd' | 'trace'> => ({
    usage: { inputTokens: spent.inputTokens, outputTokens: spent.outputTokens },
    costMicroUsd: spent.costMicroUsd,
    trace: executor.trace,
  });
  try {
    const outcome = await conversation.run();
    if ('reason' in outcome) {
      return { status: 'unavailable', reason: outcome.reason, ...result() };
    }
    const answer = composeAnswer(outcome.draft, executor, deps.now?.() ?? new Date());
    return { status: 'done', answer, ...result() };
  } catch (error) {
    if (!(error instanceof ModelUnavailableError)) throw error;
    deps.onModelError(error);
    return { status: 'unavailable', reason: error.reason, ...result() };
  } finally {
    if (spent.costMicroUsd > 0) await deps.budget.settle(turn, spent.costMicroUsd);
    else await deps.budget.release(turn);
  }
}
