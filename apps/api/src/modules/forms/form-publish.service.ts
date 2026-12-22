import { createHash } from 'node:crypto';
import { canonicalizeJson, formVersionPublishedV1 } from '@pm/contracts';
import {
  assertDefinition,
  compileForm,
  contentHash,
  FORM_DSL_SCHEMA_VERSION,
  type FormDefinition,
  FormDefinitionError,
} from '@pm/forms';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { StaleVersionError } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../platform/events/outbox.js';
import { FORM_LINT_OPTIONS } from './form-catalogue.js';
import { definitionInvalid, formNotFound, sameAuthorAndPublisher } from './form-template.errors.js';
import { storedHash, toVersion } from './form-template.mapper.js';
import type { Actor, DraftRow, FormTemplateRepository } from './form-template.repository.js';
import type { FormVersionResponse } from './form-version.contract.js';
import { earlierDefinitions } from './published-definitions.js';

const HASH_PORTS = {
  canonicalise: canonicalizeJson,
  sha256Hex: (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex'),
};

/** Turns the draft into the next immutable version (design forms-builder §2.3 and §2.6). */
export class FormPublishService {
  constructor(
    private readonly repository: FormTemplateRepository,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly outbox: Pick<Outbox, 'emit'>,
    private readonly logger: Pick<PinoLogger, 'info'>,
  ) {}

  /** Runs inside the caller's idempotent transaction. */
  async publishIn(
    tx: TenantTransaction,
    actor: Actor,
    definitionId: string,
    expectedRowVersion: number,
  ): Promise<FormVersionResponse> {
    const definition = await this.repository.findDefinition(tx, definitionId);
    // Held to the end of the transaction: a second publisher waits, then finds a newer draft.
    const draft = await this.repository.findDraft(tx, definitionId, { lock: true });
    if (definition === undefined || draft === undefined) throw formNotFound();
    if (draft.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion, draft.rowVersion);
    }
    const earlier = earlierDefinitions(
      await this.repository.listVersionDocuments(tx, definitionId),
    );
    const checked = this.check(draft, earlier);
    const version = await this.repository.insertVersion(tx, {
      tenantId: actor.tenantId,
      definitionId,
      document: draft.document,
      documentSha256: checked.hash,
      dslSchema: FORM_DSL_SCHEMA_VERSION,
      derivedFromVersionId: draft.derivedFromVersionId,
      publishedBy: actor.userId,
    });
    // Critical if it says so now or said so last time, so that dropping the flag is checked too.
    const critical = checked.definition.critical === true || earlier[0]?.critical === true;
    if (critical && draft.updatedBy === actor.userId) throw sameAuthorAndPublisher();
    const moved = await this.repository.markPublished(
      tx,
      definitionId,
      version.id,
      expectedRowVersion,
    );
    if (!moved) throw new StaleVersionError(expectedRowVersion, expectedRowVersion + 1);
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: actor.userId,
      action: 'form.version_published',
      recordType: 'form_version',
      recordId: version.id,
      after: {
        definitionId,
        number: version.number,
        derivedFromVersionId: version.derivedFromVersionId,
        documentSha256: version.documentSha256,
      },
    });
    await this.outbox.emit(tx, formVersionPublishedV1, {
      aggregateId: version.id,
      aggregateVersion: 1,
      actor: { type: 'user', id: actor.userId },
      payload: {
        version_id: version.id,
        definition_id: definitionId,
        definition_key: definition.key,
        number: version.number,
        scope: 'tenant',
      },
    });
    this.logger.info(
      { definitionId, versionId: version.id, number: version.number },
      'Form version published',
    );
    return toVersion(version);
  }

  private check(
    draft: DraftRow,
    earlierVersions: readonly FormDefinition[],
  ): { readonly definition: FormDefinition; readonly hash: string } {
    try {
      const definition = assertDefinition(draft.document, {
        ...FORM_LINT_OPTIONS,
        earlierVersions,
      });
      const hash = storedHash(contentHash(compileForm(definition), HASH_PORTS));
      return { definition, hash };
    } catch (error) {
      if (error instanceof FormDefinitionError) throw definitionInvalid(error.issues);
      throw error;
    }
  }
}
