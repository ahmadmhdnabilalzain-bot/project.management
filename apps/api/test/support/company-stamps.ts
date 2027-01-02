/** Company stamps and half-done changes beside them, for the tests of placing one on a drawing. */
import { randomUUID } from 'node:crypto';
import { createCanvas } from '@napi-rs/canvas';
import { expect, vi } from 'vitest';
import type { SignedIn } from './issued-drawing.js';
import type { MigratedPostgres } from './migrated-postgres.js';

export function picture(): Buffer {
  const canvas = createCanvas(100, 80);
  const pen = canvas.getContext('2d');
  pen.strokeStyle = '#123a7a';
  pen.lineWidth = 6;
  pen.strokeRect(3, 3, 94, 74);
  return canvas.toBuffer('image/png');
}

export interface Stamped {
  readonly stampId: string;
}

export function companyStamps(tenantId: string, fixture: () => MigratedPostgres) {
  const run = (text: string, values: unknown[] = []) => fixture().adminPool.query(text, values);

  /** A stamp of the person's company, in use, that the person may apply unless told otherwise. */
  async function stampOf(
    { person }: SignedIn,
    options: {
      status?: string;
      /** `false` for nobody, or the id of another person of the company. */
      signatory?: boolean | string;
      textEn?: string;
      purpose?: string;
      revoked?: 'asked' | 'version';
    } = {},
  ): Promise<Stamped> {
    const stampId = randomUUID();
    const owner = [tenantId, person.organisationId];
    await run(
      `insert into org_stamp (id, tenant_id, owner_org_id, purpose, name, status, created_by)
     values ($1, $2, $3, $6, 'Submission stamp', $4, $5)`,
      [
        stampId,
        ...owner,
        options.status ?? 'active',
        person.userId,
        options.purpose ?? 'submission',
      ],
    );
    await run(
      `insert into org_stamp_version (tenant_id, owner_org_id, stamp_id, version_no, image,
       image_sha256, text_en, text_ar, created_by)
     values ($1, $2, $3, 1, $4, encode(sha256($4), 'hex'), $5, 'ختم', $6)`,
      [...owner, stampId, picture(), options.textEn ?? 'Alpha Contracting LLC', person.userId],
    );
    const holder = typeof options.signatory === 'string' ? options.signatory : person.userId;
    if (options.signatory !== false) {
      await run(
        `insert into org_stamp_signatory (tenant_id, owner_org_id, stamp_id, user_id, role_label,
         authorised_by)
       values ($1, $2, $3, $4, 'Document controller', $5)`,
        [...owner, stampId, holder, randomUUID()],
      );
    }
    if (options.revoked === 'asked') {
      await run(`update org_stamp set revoke_requested_by = $2 where id = $1`, [
        stampId,
        randomUUID(),
      ]);
    }
    if (options.revoked === 'version') {
      await run(
        `update org_stamp_version set status = 'revoked', revoke_reason = 'compromised',
         revoke_effective_from = now() where stamp_id = $1`,
        [stampId],
      );
    }
    return { stampId };
  }

  /** Somebody else changes a thing and has not committed when the stamp is being placed. */
  async function behind<T>(
    change: (query: (text: string) => Promise<unknown>) => Promise<void>,
    act: () => Promise<T>,
  ) {
    const other = await fixture().adminPool.connect();
    try {
      await other.query('begin');
      await change((text) => other.query(text));
      const placing = act();
      await vi.waitFor(
        async () => {
          const waiting = await run(
            `select 1 from pg_stat_activity
             where datname = current_database() and wait_event_type = 'Lock'`,
          );
          expect(waiting.rowCount).toBeGreaterThan(0);
        },
        { timeout: 15_000, interval: 50 },
      );
      await other.query('commit');
      return await placing;
    } finally {
      await other.query('rollback');
      other.release();
    }
  }

  return { stampOf, behind };
}
