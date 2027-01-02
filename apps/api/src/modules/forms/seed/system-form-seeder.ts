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
import { SHIPPED_FORMS } from './shipped-forms.js';
import type { ShippedForm } from './system-checklists.js';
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
  /** Keys whose every version the tenant retired or revoked, which stay that way. */
  readonly withdrawn: readonly string[];
}

/** A shipped form belongs to the host, so seeding under any other organisation is refused. */
export class SeedTargetNotHostError extends Error {
  readonly code = 'FORM_SEED_NOT_HOST';

  constructor(target: SeedTarget) {
    super(
      `Organisation ${target.hostOrgId} is not the host of tenant ${target.tenantId}, ` +
        'so no shipped form was seeded.',
    );
    this.name = 'SeedTargetNotHostError';
  }
}

type Outcome = 'created' | 'updated' | 'unchanged' | 'conflict' | 'withdrawn';

/**
 * Copies the shipped forms into a tenant as `system` definitions (design forms-builder §2.3).
 * It only adds, so it is safe to run on every installation and upgrade: a document with a higher
 * seed version becomes the next version, a document that was a version once is not published
 * again, and a form the tenant withdrew stays withdrawn. A system definition has no draft, which
 * keeps the routes from editing it. The whole run is one transaction.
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
    forms: readonly ShippedForm[] = SHIPPED_FORMS,
  ): Promise<FormSeedReport> {
    const outcomes = await this.database.withTenant(target.tenantId, async (tx) => {
      // Two runs at once would both see a document as new.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`pm.forms.seed:${target.tenantId}`}, 0))`,
      );
      if (!(await this.shipped.isHost(tx, target.hostOrgId))) {
        throw new SeedTargetNotHostError(target);
      }
      const done: { readonly key: string; readonly outcome: Outcome }[] = [];
      for (const form of forms) done.push(await this.seedOne(tx, target, form));
      return done;
    });
    const keysWith = (wanted: Outcome) =>
      outcomes.filter(({ outcome }) => outcome === wanted).map(({ key }) => key);
    const report = {
      definitions: keysWith('created').length,
      versions: keysWith('created').length + keysWith('updated').length,
      conflicts: keysWith('conflict'),
      withdrawn: keysWith('withdrawn'),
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
    { seedVersion, document }: ShippedForm,
  ): Promise<{ readonly key: string; readonly outcome: Outcome }> {
    const { key } = document;
    const existing = await this.shipped.findDefinitionByKey(tx, key);
    if (existing !== undefined && existing.origin !== 'system') return { key, outcome: 'conflict' };
    const versions =
      existing === undefined ? [] : await this.repository.listVersions(tx, existing.id);
    if (versions.length > 0 && !versions.some(({ status }) => status === 'published')) {
      return { key, outcome: 'withdrawn' };
    }
    // The document is checked against its lineage only when it is new: an older one would not fit.
    const { hash } = checkDefinition(document, []);
    // An older build must not put its document on top of a newer one.
    const isSuperseded = versions.some(
      (version) => version.documentSha256 === hash || (version.seedVersion ?? 0) >= seedVersion,
    );
    if (isSuperseded) return { key, outcome: 'unchanged' };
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
        kind: document.kind,
      }));
    const version = await this.repository.insertVersion(tx, {
      tenantId: target.tenantId,
      definitionId: definition.id,
      document,
      documentSha256: hash,
      dslSchema: FORM_DSL_SCHEMA_VERSION,
      seedVersion,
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
