import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { DrizzleAttachmentRepository } from '../../src/modules/attachments/attachment.repository.js';
import type { NewAttachment } from '../../src/modules/attachments/attachment.repository.js';
import { createPool } from '../../src/platform/database/create-pool.js';
import { Database } from '../../src/platform/database/database.js';
import { projects, tenants, users } from '../../src/platform/database/schema/index.js';
import {
  PROJECT_1,
  PROJECT_2,
  RECORD_ID,
  RECORD_TYPE,
  TENANT_A,
  TENANT_B,
  USER_1,
  USER_2,
} from './attachments-fixtures.js';
import { type PostgresFixture, startPostgres } from './infrastructure.js';

/** Project 3 belongs to tenant B. Tenant A owns projects 1 and 2. */
export const PROJECT_3 = 'c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3';

const POOL = { connectTimeoutMs: 5_000, statementTimeoutMs: 10_000 } as const;

export interface AttachmentsDb {
  readonly postgres: PostgresFixture;
  /** The schema owner: runs DDL (policy mutations in the mutation tests), subject to RLS. */
  readonly ownerPool: pg.Pool;
  /** The runtime role `pm_app` on one connection: a leaked tenant or project setting would show up. */
  readonly app: Database;
  /** The abandoned-upload sweeper's own role. */
  readonly sweeper: Database;
  readonly repository: DrizzleAttachmentRepository;
  /** Inserts one attachment as the container superuser, bypassing row-level security. */
  insert(overrides?: Partial<NewAttachment> & { createdAt?: Date }): Promise<NewAttachment>;
  stop(): Promise<void>;
}

let counter = 0;

/** A real Postgres with every migration and the real role script, two tenants, three projects, two users. */
export async function startAttachmentsDb(): Promise<AttachmentsDb> {
  const postgres = await startPostgres();
  const admin = drizzle(postgres.adminPool);
  await admin.insert(tenants).values([
    { id: TENANT_A, name: 'Tenant A' },
    { id: TENANT_B, name: 'Tenant B' },
  ]);
  await admin.insert(projects).values([
    { id: PROJECT_1, tenantId: TENANT_A, name: 'A / Tower 1' },
    { id: PROJECT_2, tenantId: TENANT_A, name: 'A / Tower 2' },
    { id: PROJECT_3, tenantId: TENANT_B, name: 'B / Villa' },
  ]);
  await admin.insert(users).values([
    { id: USER_1, tenantId: TENANT_A, displayName: 'Uploader A' },
    { id: USER_2, tenantId: TENANT_B, displayName: 'Uploader B' },
  ]);
  const ownerPool = new pg.Pool({ connectionString: postgres.urlFor('pm_migrator'), max: 2 });
  const databaseFor = (role: 'pm_app' | 'pm_attachment_sweeper'): Database =>
    new Database(
      createPool({ url: postgres.urlFor(role), poolMax: 1, ...POOL }, (error) => {
        throw error;
      }),
      POOL.statementTimeoutMs,
    );
  const app = databaseFor('pm_app');
  const sweeper = databaseFor('pm_attachment_sweeper');
  return {
    postgres,
    ownerPool,
    app,
    sweeper,
    repository: new DrizzleAttachmentRepository(app),
    async insert(overrides = {}) {
      counter += 1;
      const id = `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
      const tenantId = overrides.tenantId ?? TENANT_A;
      const row: NewAttachment = {
        id,
        tenantId,
        projectId: PROJECT_1,
        recordType: RECORD_TYPE,
        recordId: RECORD_ID,
        uploadedBy: tenantId === TENANT_B ? USER_2 : USER_1,
        originalFilename: 'plan.pdf',
        declaredContentType: 'application/pdf',
        sizeBytes: 2048,
        status: 'pending_upload',
        storageKey: `t/${tenantId}/pending/${id}`,
        createdAt: new Date('2026-12-07T10:00:00.000Z'),
        ...overrides,
      };
      await postgres.adminPool.query(
        `insert into attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
           original_filename, declared_content_type, size_bytes, status, storage_key, created_at, updated_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12)`,
        [
          row.id,
          row.tenantId,
          row.projectId,
          row.recordType,
          row.recordId,
          row.uploadedBy,
          row.originalFilename,
          row.declaredContentType,
          row.sizeBytes,
          row.status,
          row.storageKey,
          row.createdAt,
        ],
      );
      return row;
    },
    async stop() {
      await app.onApplicationShutdown();
      await sweeper.onApplicationShutdown();
      await ownerPool.end();
      await postgres.stop();
    },
  };
}
