import { canonicalizeJson } from '@pm/contracts';
import { describeFormError, lintDefinition } from '@pm/forms';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { StaleVersionError } from '../../platform/concurrency/index.js';
import type { Database } from '../../platform/database/database.js';
import { isUniqueViolation } from '../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import { withAssignedKey } from './definition-key.js';
import { type DraftDocument, parseDraftDocument } from './draft-document.js';
import type {
  DefinitionListResponse,
  FormDefinitionDetailResponse,
  FormDefinitionResponse,
  FormDraftResponse,
  LintReportResponse,
  ListDefinitionsQuery,
} from './form-definition.contract.js';
import { FORM_LINT_OPTIONS } from './form-catalogue.js';
import { formNotFound, keyTaken } from './form-template.errors.js';
import { omittedIssues, reportedIssues } from './reported-issues.js';
import { toDefinition, toDraft, toVersionSummary } from './form-template.mapper.js';
import type { Actor, DefinitionRow, FormTemplateRepository } from './form-template.repository.js';
import { earlierDefinitions } from './published-definitions.js';
import { assertNoMoney } from './template-text.js';

/** Definitions and their drafts: create, list, read, edit and check. */
export class FormDefinitionService {
  constructor(
    private readonly database: Pick<Database, 'withTenant'>,
    private readonly repository: FormTemplateRepository,
    private readonly moneyGuard: Pick<MoneyGuard, 'scan' | 'check'>,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly logger: Pick<PinoLogger, 'info'>,
  ) {}

  /** Runs inside the caller's idempotent transaction. */
  async createIn(
    tx: TenantTransaction,
    actor: Actor,
    input: Readonly<Record<string, unknown>>,
  ): Promise<FormDefinitionResponse> {
    const document = this.acceptDraft(withAssignedKey(actor, input));
    let row: DefinitionRow;
    try {
      row = await this.repository.insertDefinition(tx, actor, {
        key: document.key,
        kind: document.kind,
      });
    } catch (error) {
      if (isUniqueViolation(error, 'form_definition_key_uq')) throw keyTaken(error);
      throw error;
    }
    await this.repository.insertDraft(tx, actor, row.id, document);
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: actor.userId,
      action: 'form.definition_created',
      recordType: 'form_definition',
      recordId: row.id,
      after: { key: row.key, kind: row.kind },
    });
    return toDefinition(row);
  }

  /** Throws when the body could not be stored, whatever else is wrong with it. */
  assertStorable(actor: Actor, input: Readonly<Record<string, unknown>>): void {
    parseDraftDocument(withAssignedKey(actor, input));
  }

  async list(actor: Actor, query: ListDefinitionsQuery): Promise<DefinitionListResponse> {
    const rows = await this.database.withTenant(actor.tenantId, (tx) =>
      this.repository.listDefinitions(tx, actor, { limit: query.limit + 1, after: query.cursor }),
    );
    const page = rows.slice(0, query.limit);
    return {
      items: page.map(toDefinition),
      nextCursor: rows.length > query.limit ? (page.at(-1)?.key ?? null) : null,
    };
  }

  get(actor: Actor, id: string): Promise<FormDefinitionDetailResponse> {
    return this.database.withTenant(actor.tenantId, async (tx) => {
      const definition = await this.require(tx, id);
      const versions = await this.repository.listVersions(tx, id);
      return { ...toDefinition(definition), versions: versions.map(toVersionSummary) };
    });
  }

  draft(actor: Actor, id: string): Promise<FormDraftResponse> {
    return this.database.withTenant(actor.tenantId, async (tx) => {
      const draft = await this.repository.findDraft(tx, id);
      if (draft === undefined) throw formNotFound();
      return toDraft(draft);
    });
  }

  async saveDraft(
    actor: Actor,
    id: string,
    expectedRowVersion: number,
    input: Readonly<Record<string, unknown>>,
  ): Promise<FormDraftResponse> {
    const document = this.acceptDraft(input);
    const saved = await this.database.withTenant(actor.tenantId, async (tx) => {
      const definition = await this.require(tx, id);
      if (document.key !== definition.key || document.kind !== definition.kind) {
        throw new RequestValidationError([
          { path: 'document', message: 'The key and kind of a definition cannot change.' },
        ]);
      }
      const current = await this.repository.findDraft(tx, id, { lock: true });
      if (current === undefined) throw formNotFound();
      if (current.rowVersion !== expectedRowVersion) {
        throw new StaleVersionError(expectedRowVersion, current.rowVersion);
      }
      // Saving the same content is no edit: the last editor stays who they were.
      if (canonicalizeJson(current.document) === canonicalizeJson(document))
        return toDraft(current);
      const row = await this.repository.replaceDraft(tx, actor, id, expectedRowVersion, document);
      // The row is locked and at the expected version, so it cannot have gone.
      if (row === undefined) throw formNotFound();
      return toDraft(row);
    });
    this.logger.info({ definitionId: id, rowVersion: saved.rowVersion }, 'Form draft saved');
    return saved;
  }

  /** The publish checks on the draft, with messages in both languages. */
  lint(actor: Actor, id: string): Promise<LintReportResponse> {
    return this.database.withTenant(actor.tenantId, async (tx) => {
      const draft = await this.repository.findDraft(tx, id);
      if (draft === undefined) throw formNotFound();
      const earlierVersions = earlierDefinitions(
        await this.repository.listVersionDocuments(tx, id),
      );
      const result = lintDefinition(draft.document, { ...FORM_LINT_OPTIONS, earlierVersions });
      return {
        ok: result.ok,
        omitted: omittedIssues(result.issues),
        issues: reportedIssues(result.issues).map((found) => ({
          code: found.code,
          path: [...found.path],
          message: {
            en: describeFormError(found.code, 'en', found.params),
            ar: describeFormError(found.code, 'ar', found.params),
          },
        })),
      };
    });
  }

  /** What every write of a draft passes before anything is stored. */
  private acceptDraft(input: Readonly<Record<string, unknown>>): DraftDocument {
    const document = parseDraftDocument(input);
    assertNoMoney(this.moneyGuard, document);
    return document;
  }

  private async require(tx: TenantTransaction, id: string): Promise<DefinitionRow> {
    const row = await this.repository.findDefinition(tx, id);
    if (row === undefined) throw formNotFound();
    return row;
  }
}
