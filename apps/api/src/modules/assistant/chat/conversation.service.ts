/**
 * A person's own conversations: reading, renaming, deleting and rating them (design §2.3 and
 * §6.2). Row security shows each method the asker's rows only, so another person's conversation
 * is simply not found.
 */
import type {
  AssistantConversationDetail,
  AssistantConversationSummary,
  AssistantDeletion,
  AssistantFeedbackRequest,
} from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { AssistantConversationNotFoundError } from '../assistant.errors.js';
import type { Asker } from './asker.js';
import { recordConversationEvent } from './conversation.audit.js';
import type { ConversationRepository } from './conversation.repository.js';
import { toConversation, toTurn } from './turn.mapper.js';

const LISTED_CONVERSATIONS = 50;

export interface ConversationDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly conversations: ConversationRepository;
  readonly audit: Pick<AuditWriter, 'record'>;
}

export class AssistantConversationService {
  constructor(private readonly deps: ConversationDependencies) {}

  async list(asker: Asker): Promise<{ items: AssistantConversationSummary[] }> {
    const rows = await this.own(asker, (tx) =>
      this.deps.conversations.list(tx, LISTED_CONVERSATIONS),
    );
    return { items: rows.map(toConversation) };
  }

  async get(asker: Asker, id: string): Promise<AssistantConversationDetail> {
    return this.own(asker, async (tx) => {
      const row = await this.deps.conversations.find(tx, id);
      if (!row) throw new AssistantConversationNotFoundError();
      const turns = await this.deps.conversations.turns(tx, id);
      return { ...toConversation(row), turns: turns.map(toTurn) };
    });
  }

  async rename(
    asker: Asker,
    id: string,
    expectedRowVersion: number,
    title: string,
  ): Promise<AssistantConversationSummary> {
    return this.own(asker, async (tx) => {
      const before = await this.deps.conversations.find(tx, id);
      if (!before) throw new AssistantConversationNotFoundError();
      assertRowVersionMatches(expectedRowVersion, before.rowVersion);
      const after = await this.deps.conversations.rename(tx, id, title);
      if (!after) throw new AssistantConversationNotFoundError();
      return toConversation(after);
    });
  }

  async remove(asker: Asker, id: string): Promise<AssistantDeletion> {
    return this.own(asker, async (tx) => {
      if (!(await this.deps.conversations.remove(tx, id))) {
        throw new AssistantConversationNotFoundError();
      }
      await recordConversationEvent(
        this.deps.audit,
        tx,
        asker,
        'assistant.conversation.deleted',
        id,
        { deleted: 1 },
      );
      return { deleted: 1 };
    });
  }

  async removeAll(asker: Asker): Promise<AssistantDeletion> {
    return this.own(asker, async (tx) => {
      const deleted = await this.deps.conversations.removeAll(tx);
      await recordConversationEvent(
        this.deps.audit,
        tx,
        asker,
        'assistant.conversation.deleted',
        asker.projectId,
        { deleted },
      );
      return { deleted };
    });
  }

  async rate(
    asker: Asker,
    turnId: string,
    feedback: AssistantFeedbackRequest,
  ): Promise<AssistantFeedbackRequest> {
    return this.own(asker, async (tx) => {
      const { verdict, reason = null } = feedback;
      if (!(await this.deps.conversations.rate(tx, turnId, verdict, reason))) {
        throw new AssistantConversationNotFoundError();
      }
      await recordConversationEvent(
        this.deps.audit,
        tx,
        asker,
        'assistant.feedback.recorded',
        turnId,
        { verdict, reason },
      );
      return feedback;
    });
  }

  private own<T>(asker: Asker, work: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    return this.deps.database.withScope(asker.scope, work);
  }
}
