/**
 * Runs the tool calls of one turn (design §4). A tool the asker may not use is not offered, and a
 * call of it anyway answers as if nothing were there.
 */
import { ASSISTANT_LIMITS } from '@pm/contracts';
import { z } from 'zod';
import type { ToolCall, ToolDefinition } from '../model/model.port.js';
import { envelopeOf, guardReading, type SafeReading } from './envelope.js';
import type {
  AskContext,
  AssistantTool,
  ToolRecord,
} from '../../../platform/assistant-tools/tool.js';

export type ToolOutcome =
  'read' | 'refused' | 'invalid_arguments' | 'failed' | 'over_limit' | 'timed_out';

export interface ToolTrace {
  readonly tool: string;
  readonly outcome: ToolOutcome;
  readonly records: number;
}

export interface ExecutorDependencies {
  readonly tools: readonly AssistantTool[];
  readonly context: AskContext;
  /** Told of a tool that threw: the turn goes on, and the failure must be seen. */
  readonly onFailure: (tool: string, error: unknown) => void;
  readonly now?: () => Date;
}

export const recordKey = (recordType: string, recordId: string): string =>
  `${recordType}:${recordId}`;

/** Tool arguments are flat objects, so their names are all that has to be ordered. */
const canonical = (args: unknown): string =>
  JSON.stringify(args, Object.keys(args as object).sort());

const note = (text: string): string => JSON.stringify({ records: [], note: text });

export class ToolExecutor {
  private readonly offered: ReadonlyMap<string, AssistantTool>;
  /** Every record the model was shown: only these can be cited. */
  readonly records = new Map<string, ToolRecord>();
  readonly trace: ToolTrace[] = [];
  /** By tool and arguments: asked again, only the later reading says what is recorded. */
  private readonly latest = new Map<string, SafeReading>();

  constructor(private readonly deps: ExecutorDependencies) {
    this.offered = new Map(
      deps.tools
        .filter(
          (tool) =>
            tool.requires.every((permission) => deps.context.may(permission)) &&
            (tool.allows?.(deps.context) ?? true),
        )
        .map((tool) => [tool.name, tool]),
    );
  }

  get readings(): SafeReading[] {
    return [...this.latest.values()];
  }

  get exhausted(): boolean {
    return this.trace.length >= ASSISTANT_LIMITS.toolCallsPerTurn;
  }

  /** A failed read means the answer may not say that nothing is recorded. */
  get failed(): boolean {
    return this.trace.some((entry) => entry.outcome === 'failed');
  }

  definitions(): ToolDefinition[] {
    return [...this.offered.values()].map(({ name, description, argsSchema }) => ({
      name,
      description,
      inputSchema: z.toJSONSchema(argsSchema),
    }));
  }

  /**
   * The content the model gets back for one call. Once `deadline` has passed, what a read still
   * returns is dropped: it is neither citable nor counted.
   */
  async run(call: ToolCall, deadline?: AbortSignal): Promise<string> {
    if (this.exhausted) {
      return this.refuse(call, 'over_limit', 'No further tool calls in this turn.');
    }
    const tool = this.offered.get(call.name);
    if (!tool) return this.refuse(call, 'refused', 'Nothing is there.');
    const args = tool.argsSchema.safeParse(call.args);
    if (!args.success) return this.refuse(call, 'invalid_arguments', 'Invalid arguments.');
    try {
      const read = await tool.read(this.deps.context, args.data);
      if (deadline?.aborted) return this.refuse(call, 'timed_out', 'This took too long.');
      const reading = guardReading(read, this.deps.context.maxClass);
      const { content, shown } = envelopeOf(tool.name, reading, this.deps.now?.() ?? new Date());
      for (const record of shown) {
        this.records.set(recordKey(record.recordType, record.recordId), record);
      }
      this.latest.set(`${tool.name} ${canonical(args.data)}`, { ...reading, records: shown });
      this.trace.push({ tool: tool.name, outcome: 'read', records: shown.length });
      return content;
    } catch (error) {
      this.deps.onFailure(tool.name, error);
      return this.refuse(call, 'failed', 'This could not be read. Do not say that nothing exists.');
    }
  }

  private refuse(call: ToolCall, outcome: ToolOutcome, text: string): string {
    // A name the model made up is not a label of anything.
    const tool = this.offered.has(call.name) ? call.name : 'unknown';
    this.trace.push({ tool, outcome, records: 0 });
    return note(text);
  }
}
