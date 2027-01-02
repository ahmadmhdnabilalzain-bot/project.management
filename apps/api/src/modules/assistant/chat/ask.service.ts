/**
 * Asking the assistant (design §3). A turn is opened in one short transaction, answered with no
 * transaction held, and closed in another.
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  type AskAssistantRequest,
  ASSISTANT_LIMITS,
  type AssistantStatusResponse,
  type AssistantTurnResponse,
  type ModuleSwitches,
} from '@pm/contracts';
import type { PinoLogger } from 'nestjs-pino';
import type { AssistantTools } from '../../../platform/assistant-tools/registry.js';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { IdempotencyKeyReusedError } from '../../../platform/idempotency/idempotency.errors.js';
import type { IdempotencyService } from '../../../platform/idempotency/idempotency.service.js';
import {
  AssistantAnswerNotKeptError,
  AssistantKeyReusedError,
  AssistantNotEnabledError,
  AssistantRateLimitedError,
  AssistantReferenceError,
  AssistantTurnInProgressError,
} from '../assistant.errors.js';
import type { AiBudgetRepository } from '../budget/budget.repository.js';
import type { AiBudgetService } from '../budget/budget.service.js';
import { type ClientSector, evaluateGate, type GateInput } from '../gate.js';
import type { AssistantModelSource } from '../model/model-source.js';
import type { AssistantModelPort, ModelMessage } from '../model/model.port.js';
import {
  type AssistantSettingsRepository,
  TENANT_DEFAULTS,
  type TenantSettings,
} from '../settings/settings.repository.js';
import { runTurn, type TurnResult } from '../turn/turn-runner.js';
import { type Asker, mayOnProject } from './asker.js';
import { failureOf } from '../turn/failure.js';
import { recordConversationEvent } from './conversation.audit.js';
import type { ConversationRepository, TurnRow } from './conversation.repository.js';
import { historyOf, toTurn } from './turn.mapper.js';
import { UNKEPT_ANSWER, unkeptTurnRequest } from './unkept-turn.js';

const HOUR_MS = 3_600_000;
const STALE_AFTER_MS = ASSISTANT_LIMITS.reservationTtlSeconds * 1_000;

export interface AskDependencies {
  readonly database: Pick<Database, 'withScope' | 'withTenant'>;
  readonly conversations: ConversationRepository;
  readonly settings: AssistantSettingsRepository;
  readonly budget: Pick<AiBudgetService, 'reserve' | 'settle' | 'release'>;
  readonly usage: Pick<AiBudgetRepository, 'askedSince'>;
  readonly tools: Pick<AssistantTools, 'all'>;
  /** A module that is off answers nothing on its routes, so no tool reads it either. */
  readonly switches: Pick<ModuleSwitches, 'isResourceEnabled'>;
  readonly models: Pick<AssistantModelSource, 'current'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly idempotency: Pick<IdempotencyService, 'execute' | 'replay'>;
  readonly logger: Pick<PinoLogger, 'info' | 'error'>;
  readonly sector: ClientSector;
  readonly now?: () => Date;
}

interface Switches {
  readonly gate: GateInput;
  readonly tenant: TenantSettings | undefined;
}

interface Opened {
  readonly row: TurnRow;
  readonly requestKey: string;
  readonly request: AskAssistantRequest;
  readonly history: readonly ModelMessage[];
  readonly startedConversation: boolean;
}

export class AssistantAskService {
  constructor(private readonly deps: AskDependencies) {}

  async status(asker: Asker): Promise<AssistantStatusResponse> {
    const { gate, tenant } = await this.switches(asker);
    const retentionDays = tenant?.retentionDays ?? TENANT_DEFAULTS.retentionDays;
    const closed = evaluateGate(gate);
    const reason =
      closed === 'statement_pending'
        ? closed
        : closed !== 'ok'
          ? ('not_enabled' as const)
          : this.deps.models.current() === null
            ? ('no_model' as const)
            : ('ok' as const);
    return { available: reason === 'ok', reason, retentionDays };
  }

  async ask(
    asker: Asker,
    requestKey: string,
    request: AskAssistantRequest,
  ): Promise<AssistantTurnResponse> {
    const replayed = await this.replayOf(asker, requestKey, request);
    if (replayed) return replayed;
    const { gate, tenant } = await this.switches(asker);
    const model = this.deps.models.current();
    if (evaluateGate(gate) !== 'ok' || model === null) throw new AssistantNotEnabledError();
    const opened = await this.open(asker, requestKey, request);
    let result: TurnResult;
    try {
      result = await this.answer(asker, opened, { model, tenant });
    } catch (error) {
      // Nothing was answered, so nothing stays: the same key may be sent again.
      await this.discard(asker, opened);
      throw error;
    }
    return this.close(asker, opened, result, tenant);
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private own<T>(asker: Asker, work: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    return this.deps.database.withScope(asker.scope, work);
  }

  private async switches(asker: Asker): Promise<Switches> {
    const { settings, sector } = this.deps;
    return this.own(asker, async (tx) => {
      const tenant = await settings.findTenant(tx);
      const project = await settings.findProject(tx, asker.projectId);
      return { tenant, gate: { sector, tenant, project } };
    });
  }

  private async replayOf(
    asker: Asker,
    requestKey: string,
    request: AskAssistantRequest,
  ): Promise<AssistantTurnResponse | undefined> {
    const { question, conversationId } = request;
    const row = await this.own(asker, async (tx) => {
      // A turn a crash left running is closed first, or its retry would wait for it for good.
      await this.abandonStale(tx);
      return this.deps.conversations.turnByKey(tx, requestKey);
    });
    if (!row) {
      await this.refuseIfUnkept(asker, requestKey, request);
      return undefined;
    }
    const sameConversation = conversationId === undefined || conversationId === row.conversationId;
    if (row.question !== question || !sameConversation) throw new AssistantKeyReusedError();
    if (row.status === 'running') throw new AssistantTurnInProgressError();
    return toTurn(row);
  }

  /** Refuses a retry of a question that was answered and then not kept. */
  private async refuseIfUnkept(
    asker: Asker,
    requestKey: string,
    request: AskAssistantRequest,
  ): Promise<void> {
    const marker = unkeptTurnRequest(asker, requestKey, request);
    let answered: unknown;
    try {
      answered = await this.deps.idempotency.replay(marker);
    } catch (error) {
      // The route's own refusal of a key used for another question.
      if (error instanceof IdempotencyKeyReusedError) throw new AssistantKeyReusedError();
      throw error;
    }
    if (answered) throw new AssistantAnswerNotKeptError();
  }

  private abandonStale(tx: TenantTransaction): Promise<void> {
    const before = new Date(this.now().getTime() - STALE_AFTER_MS);
    return this.deps.conversations.abandonStale(tx, before);
  }

  private async open(
    asker: Asker,
    requestKey: string,
    request: AskAssistantRequest,
  ): Promise<Opened> {
    const { question, conversationId } = request;
    const { conversations, usage } = this.deps;
    const now = this.now();
    return this.own(asker, async (tx) => {
      await this.abandonStale(tx);
      const since = new Date(now.getTime() - HOUR_MS);
      if (
        (await usage.askedSince(tx, asker.principal.userId, since)) >= ASSISTANT_LIMITS.turnsPerHour
      ) {
        throw new AssistantRateLimitedError();
      }
      const owner = {
        tenantId: asker.principal.tenantId,
        projectId: asker.projectId,
        ownerOrgId: asker.scope.partyOrgId,
        ownerParticipantId: asker.scope.participantId,
        ownerUserId: asker.principal.userId,
      };
      const existing =
        conversationId === undefined ? undefined : await conversations.find(tx, conversationId);
      if (conversationId !== undefined && !existing) throw new AssistantReferenceError();
      const conversation =
        existing ??
        (await conversations.create(tx, {
          ...owner,
          title: question.slice(0, ASSISTANT_LIMITS.conversationTitleCharacters),
        }));
      const history = historyOf(
        await conversations.recentTurns(tx, conversation.id, ASSISTANT_LIMITS.historyTurns),
      );
      const row = await conversations.start(tx, {
        ...owner,
        id: randomUUID(),
        conversationId: conversation.id,
        seq: await conversations.nextSeq(tx, conversation.id),
        requestKey,
        question,
        createdAt: now,
      });
      // The transaction rolls back, so a conversation created for this question goes with it.
      if (!row) throw new AssistantTurnInProgressError();
      return { row, requestKey, request, history, startedConversation: !existing };
    });
  }

  private async answer(
    asker: Asker,
    { row, history }: Opened,
    switches: { model: AssistantModelPort; tenant: TenantSettings | undefined },
  ): Promise<TurnResult> {
    const { principal, projectId, scope } = asker;
    const { tenantId, userId, orgId } = principal;
    const { logger, budget, tools } = this.deps;
    return runTurn(
      {
        gate: async () => (await this.switches(asker)).gate,
        model: switches.model,
        budget,
        history,
        tools: tools.all(),
        context: {
          tenantId,
          projectId,
          userId,
          orgId,
          principal,
          scope,
          may: (permission) =>
            this.deps.switches.isResourceEnabled(permission.split(':')[0] ?? '') &&
            mayOnProject(principal, projectId, permission),
          maxClass: switches.tenant?.maxClass === 'S2' ? 'S2' : 'S1',
        },
        onFailure: (tool, error) => {
          logger.error(
            { turnId: row.id, tool, failure: failureOf(error) },
            'Assistant tool failed',
          );
        },
        onModelError: (error) => {
          logger.error({ turnId: row.id, err: error }, 'Assistant model unavailable');
        },
        ...(this.deps.now ? { now: this.deps.now } : {}),
      },
      { tenantId, turnId: row.id, userId, projectId },
      row.question,
    );
  }

  private async discard(asker: Asker, { row, startedConversation }: Opened): Promise<void> {
    await this.own(asker, async (tx) => {
      if (startedConversation) await this.deps.conversations.remove(tx, row.conversationId);
      else {
        await this.deps.conversations.refuse(tx, row.id);
      }
    });
  }

  private async close(
    asker: Asker,
    { row, requestKey, request }: Opened,
    result: TurnResult,
    tenant: TenantSettings | undefined,
  ): Promise<AssistantTurnResponse> {
    const done = result.status === 'done';
    const end = {
      status: result.status,
      unavailableReason: done ? null : result.reason,
      answer: done ? { parts: result.answer.parts, asOf: result.answer.asOf } : null,
      toolCalls: result.trace.length,
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      costMicroUsd: result.costMicroUsd,
    };
    const keep = async (tx: TenantTransaction): Promise<void> => {
      await this.deps.conversations.finish(tx, row.id, end);
      await this.deps.conversations.touch(tx, row.conversationId, this.now());
      // Ids, counts and a hash: never the words of the question or of the answer.
      await recordConversationEvent(
        this.deps.audit,
        tx,
        asker,
        `assistant.turn.${done ? 'completed' : 'unavailable'}`,
        row.id,
        {
          conversationId: row.conversationId,
          questionSha256: createHash('sha256').update(row.question).digest('hex'),
          tools: result.trace,
          inputTokens: end.inputTokens,
          outputTokens: end.outputTokens,
          costMicroUsd: end.costMicroUsd,
          ...(done ? { ungrounded: result.answer.ungrounded } : { reason: result.reason }),
        },
      );
      // Keeping nothing: the rows only carried the turn while it ran.
      if (tenant?.retentionDays === 0) {
        await this.deps.conversations.remove(tx, row.conversationId);
      }
    };
    if (tenant?.retentionDays !== 0) await this.own(asker, keep);
    else {
      // The mark of the key commits with the removal, so there is no moment without either.
      await this.deps.idempotency.execute(
        unkeptTurnRequest(asker, requestKey, request),
        async (tx) => {
          await keep(tx);
          return UNKEPT_ANSWER;
        },
      );
    }
    this.deps.logger.info(
      { turnId: row.id, status: result.status, tools: result.trace },
      'Assistant turn finished',
    );
    return toTurn({ ...row, ...end });
  }
}
