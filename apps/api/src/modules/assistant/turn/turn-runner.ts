/**
 * One turn (design §3.1, §6.3): the budget is reserved, the model and the tools take turns within
 * fixed limits, and the answer is composed by our code. What was spent is always booked.
 */
import { ASSISTANT_LIMITS } from '@pm/contracts';
import { type Answer, composeAnswer } from '../answer/compose.js';
import {
  AiGovernmentApprovalRequiredError,
  AiStatementNotAcceptedError,
  AssistantNotEnabledError,
} from '../assistant.errors.js';
import type { AiBudgetService, BudgetTurn } from '../budget/budget.service.js';
import { evaluateGate, type GateInput } from '../gate.js';
import {
  type AssistantModelPort,
  costOf,
  type ModelMessage,
  type ModelReply,
  type ModelRequest,
  ModelUnavailableError,
  type ModelUsage,
  type ToolCall,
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
  /**
   * Reads the switches as they are now. The turn asks before it starts and before every model
   * call, so that no caller can forget to, and a switch turned off stops a turn that is running.
   */
  readonly gate: () => Promise<GateInput>;
  readonly model: AssistantModelPort;
  /** What the adapter to an outside model takes out of the text. */
  readonly personNames: readonly string[];
  /** Earlier questions of the conversation and what was listed for them, oldest first. */
  readonly history?: readonly ModelMessage[];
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

/** Generous on purpose: two characters a token, and an answer of the full length. */
function unreportedCostOf({ pricing }: AssistantModelPort, request: ModelRequest): number {
  const { system, messages, tools, maxOutputTokens } = request;
  const inputTokens = Math.ceil(JSON.stringify({ system, messages, tools }).length / 2);
  return costOf(pricing, { inputTokens, outputTokens: maxOutputTokens });
}

const GATE_REFUSALS = {
  government_locked: AiGovernmentApprovalRequiredError,
  not_enabled: AssistantNotEnabledError,
  statement_pending: AiStatementNotAcceptedError,
} as const;

async function assertOpen(deps: TurnDependencies): Promise<void> {
  const gate = evaluateGate(await deps.gate());
  if (gate !== 'ok') throw new GATE_REFUSALS[gate]();
}

class Conversation {
  private readonly messages: ModelMessage[];
  private readonly deadline: AbortSignal;

  constructor(
    private readonly deps: TurnDependencies,
    private readonly executor: ToolExecutor,
    private readonly spent: Spent,
    question: string,
  ) {
    this.messages = [...(deps.history ?? []), { role: 'user', text: question }];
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
      // A reply cut off in the middle is not a finished answer, and its tool calls are not whole.
      if (reply.stop === 'max_tokens') return { reason: 'invalid_output' };
      if (reply.toolCalls.length === 0) return { draft: reply.text };
      await this.runTools(reply);
    }
    return { reason: 'invalid_output' };
  }

  private async ask(): Promise<ModelReply> {
    // Before the deadline below is armed: nothing may be awaited between arming it and racing it,
    // or a deadline that passes meanwhile is a rejection nobody hears, which ends the process.
    await assertOpen(this.deps);
    const callTimeout = AbortSignal.timeout(
      this.deps.modelCallTimeoutMs ?? ASSISTANT_LIMITS.modelCallTimeoutMs,
    );
    const signal = AbortSignal.any([this.deadline, callTimeout]);
    const aborted = new Promise<never>((_resolve, reject) => {
      const give = (): void => {
        reject(new ModelUnavailableError('timeout'));
      };
      signal.addEventListener('abort', give, { once: true });
    });
    if (signal.aborted) throw new ModelUnavailableError('timeout');
    const request: ModelRequest = {
      system: SYSTEM_PROMPT,
      messages: [...this.messages],
      tools: this.executor.definitions(),
      toolChoice: this.executor.exhausted ? 'none' : 'auto',
      maxOutputTokens: ASSISTANT_LIMITS.outputTokens,
      signal,
      personNames: this.deps.personNames,
    };
    let reply: ModelReply | undefined;
    // A call sent again is booked as often as it was sent.
    let sendings = 1;
    const onRetry = (): void => {
      sendings += 1;
    };
    try {
      reply = await Promise.race([this.deps.model.complete({ ...request, onRetry }), aborted]);
    } finally {
      // Sent and never answered: the provider may bill it all the same.
      if (!reply) {
        this.spent.costMicroUsd += sendings * unreportedCostOf(this.deps.model, request);
      }
    }
    this.spent.inputTokens += reply.usage.inputTokens;
    this.spent.outputTokens += reply.usage.outputTokens;
    this.spent.costMicroUsd += sendings * costOf(this.deps.model.pricing, reply.usage);
    return reply;
  }

  /** A tool that hangs must not hold the turn, or its reservation, past the turn's deadline. */
  private async read(call: ToolCall): Promise<string> {
    const late = (): ModelUnavailableError =>
      new ModelUnavailableError('timeout', {
        cause: new Error(`The tool ${call.name} did not answer before the turn's deadline.`),
      });
    if (this.deadline.aborted) throw late();
    const reading = this.executor.run(call, this.deadline);
    const aborted = new Promise<never>((_resolve, reject) => {
      this.deadline.addEventListener(
        'abort',
        () => {
          reject(late());
        },
        { once: true },
      );
    });
    return Promise.race([reading, aborted]);
  }

  private async runTools(reply: ModelReply): Promise<void> {
    const results: { callId: string; content: string }[] = [];
    for (const call of reply.toolCalls) {
      results.push({ callId: call.id, content: await this.read(call) });
    }
    this.messages.push(
      {
        role: 'assistant',
        text: reply.text,
        toolCalls: reply.toolCalls,
        replay: reply.replay,
      },
      { role: 'tool', results },
    );
  }
}

/** Throws before any model call when the assistant may not run or the budget is used up. */
export async function runTurn(
  deps: TurnDependencies,
  turn: BudgetTurn,
  question: string,
): Promise<TurnResult> {
  await assertOpen(deps);
  await deps.budget.reserve(turn);
  // From here on, whatever fails, the reservation is settled or given back.
  const spent: Spent = { inputTokens: 0, outputTokens: 0, costMicroUsd: 0 };
  let executor: ToolExecutor | undefined;
  const result = (): Pick<TurnResult, 'usage' | 'costMicroUsd' | 'trace'> => ({
    usage: { inputTokens: spent.inputTokens, outputTokens: spent.outputTokens },
    costMicroUsd: spent.costMicroUsd,
    trace: executor?.trace ?? [],
  });
  try {
    executor = new ToolExecutor(deps);
    const outcome = await new Conversation(deps, executor, spent, question).run();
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
