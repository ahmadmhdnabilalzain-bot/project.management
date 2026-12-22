import { sql } from 'drizzle-orm';
import { formVersionPublishedV1 } from '@pm/contracts';
import { FORM_DSL_SCHEMA_VERSION } from '@pm/forms';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import { checkDefinition } from '../check-definition.js';
import type { FormTemplateRepository } from '../form-template.repository.js';
import { earlierDefinitions } from '../published-definitions.js';
import { SYSTEM_CHECKLISTS } from './system-checklists.js';
import { SystemFormRepository } from './system-form.repository.js';

export interface SeedTarget {
  readonly tenantId: string;
  /** The host organisation: a shipped form serves every project of the installation. */
  readonly hostOrgId: string;
}

export interface FormSeedReport {
  readonly definitions: number;
  readonly versions: number;
  /** Keys the tenant already uses for a form of its own, which is left alone. */
  readonly conflicts: readonly string[];
}

type Outcome = 'created' | 'updated' | 'unchanged' | 'conflict';

type ShippedDocument = Readonly<Record<string, unknown>>;

/**
 * Copies the shipped forms into a tenant as `system` definitions (design forms-builder §2.3).
 * It only adds, so it is safe to run on every installation and upgrade: a changed document
 * becomes the next version, and a document that was a version once is not published again, so a
 * retired version stays retired. A system definition has no draft, which keeps the routes from
 * editing it. The whole run is one transaction.
 */
export class SystemFormSeeder {
  private readonly shipped = new SystemFormRepository();

  constructor(
    private readonly database: Pick<Database, 'withTenant'>,
    private readonly repository: FormTemplateRepository,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly outbox: Pick<Outbox, 'emit'>,
    private readonly logger: Pick<PinoLogger, 'info' | 'warn'>,
  ) {}

  async seed(
    target: SeedTarget,
    documents: readonly ShippedDocument[] = SYSTEM_CHECKLISTS,
  ): Promise<FormSeedReport> {
    const outcomes = await this.database.withTenant(target.tenantId, async (tx) => {
      // Two runs at once would both see a document as new.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`pm.forms.seed:${target.tenantId}`}, 0))`,
      );
      const done: { readonly key: string; readonly outcome: Outcome }[] = [];
      for (const document of documents) done.push(await this.seedOne(tx, target, document));
      return done;
    });
    const report = {
      definitions: outcomes.filter(({ outcome }) => outcome === 'created').length,
      versions: outcomes.filter(({ outcome }) => outcome === 'created' || outcome === 'updated')
        .length,
      conflicts: outcomes.filter(({ outcome }) => outcome === 'conflict').map(({ key }) => key),
    };
    if (report.conflicts.length > 0) {
      this.logger.warn({ keys: report.conflicts }, 'Shipped forms left out: the key is in use');
    }
    this.logger.info({ ...report, tenantId: target.tenantId }, 'Shipped forms seeded');
    return report;
  }

  private async seedOne(
    tx: TenantTransaction,
    target: SeedTarget,
    document: ShippedDocument,
  ): Promise<{ readonly key: string; readonly outcome: Outcome }> {
    const key = String(document['key']);
    const existing = await this.shipped.findDefinitionByKey(tx, key);
    if (existing !== undefined && existing.origin !== 'system') return { key, outcome: 'conflict' };
    const versions =
      existing === undefined ? [] : await this.repository.listVersions(tx, existing.id);
    // The document is checked against its lineage only when it is new: an older one would not fit.
    const { hash } = checkDefinition(document, []);
    if (versions.some((version) => version.documentSha256 === hash)) {
      return { key, outcome: 'unchanged' };
    }
    if (existing !== undefined) {
      const earlier = await this.repository.listVersionDocuments(tx, existing.id);
      checkDefinition(document, earlierDefinitions(earlier));
    }
    const definition =
      existing ??
      (await this.shipped.insertDefinition(tx, {
        tenantId: target.tenantId,
        ownerOrgId: target.hostOrgId,
        key,
        kind: String(document['kind']),
      }));
    const version = await this.repository.insertVersion(tx, {
      tenantId: target.tenantId,
      definitionId: definition.id,
      document,
      documentSha256: hash,
      dslSchema: FORM_DSL_SCHEMA_VERSION,
    });
    await this.audit.record(tx, {
      actorType: 'system',
      action: 'form.version_published',
      recordType: 'form_version',
      recordId: version.id,
      after: { definitionId: definition.id, number: version.number, documentSha256: hash },
    });
    await this.outbox.emit(tx, formVersionPublishedV1, {
      aggregateId: version.id,
      aggregateVersion: 1,
      actor: { type: 'system' },
      payload: {
        version_id: version.id,
        definition_id: definition.id,
        definition_key: key,
        number: version.number,
        scope: 'tenant',
      },
    });
    return { key, outcome: existing === undefined ? 'created' : 'updated' };
  }
}
