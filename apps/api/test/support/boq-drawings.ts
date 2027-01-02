/** A published drawing sheet for the bill of quantities: its owner's rows, and who was given it. */
import { randomUUID } from 'node:crypto';
import type { Person } from './seats.js';
import type { Pool } from 'pg';

export interface Sheet {
  readonly drawingId: string;
  readonly revisionId: string;
}

/** A1 in points, as the measuring job records a page. */
export const SHEET_SIZE = { width: 2384, height: 1684 } as const;

export interface SheetSetup {
  readonly tenantId: string;
  readonly projectId: string;
  readonly owner: Person;
  readonly recipients: readonly Person[];
}

let issued = 0;

/** One published revision of a new drawing, or of `drawingId`, with one measured page. */
export async function publishSheet(
  pool: Pool,
  { tenantId, projectId, owner, recipients }: SheetSetup,
  drawingId?: string,
): Promise<Sheet> {
  issued += 1;
  const sheet = { drawingId: drawingId ?? randomUUID(), revisionId: randomUUID() };
  const ref = `DWG-TWR-${String(issued).padStart(4, '0')}`;
  const sha = String(issued).padStart(64, '0');
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(
      `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true),
              set_config('app.participant_id', $3, true), set_config('app.party_org_id', $4, true)`,
      [tenantId, projectId, owner.participantId, owner.organisationId],
    );
    if (drawingId === undefined) {
      await client.query(
        `insert into record_number_issue
           (tenant_id, project_id, series, number, sequence_value, scheme_version)
         values ($1, $2, 'DWG', $3, $4, 0)`,
        [tenantId, projectId, ref, issued],
      );
      await client.query(
        `insert into drawings (id, tenant_id, project_id, owner_org_id, ref, title_en,
           discipline_code, drawing_type)
         values ($1, $2, $3, $4, $5, 'Ground floor', 'ARC', 'ifc')`,
        [sheet.drawingId, tenantId, projectId, owner.organisationId, ref],
      );
    }
    await client.query(
      `insert into drawing_revisions (id, tenant_id, project_id, drawing_id, owner_org_id, seq,
         code, reason_for_issue, status_code, file_sha256)
       values ($1, $2, $3, $4, $5, $6, $7, 'For construction', 'IFC', $8)`,
      [
        sheet.revisionId,
        tenantId,
        projectId,
        sheet.drawingId,
        owner.organisationId,
        issued,
        `C${String(issued).padStart(2, '0')}`,
        sha,
      ],
    );
    await client.query(`select pm_grants.grant_record_access('drawing_revision', $1, $2, $3)`, [
      sheet.revisionId,
      owner.organisationId,
      'originator',
    ]);
    for (const recipient of recipients) {
      await client.query(`select pm_grants.grant_record_access('drawing_revision', $1, $2, $3)`, [
        sheet.revisionId,
        recipient.organisationId,
        'addressee',
      ]);
    }
    // Only one revision of a drawing is published at a time.
    await client.query(
      `update drawing_revisions set container = 'archived', archive_reason = 'superseded'
        where drawing_id = $1 and container = 'published'`,
      [sheet.drawingId],
    );
    for (const container of ['shared', 'published']) {
      await client.query(`update drawing_revisions set container = $2 where id = $1`, [
        sheet.revisionId,
        container,
      ]);
    }
    await client.query(`update drawings set current_published_revision_id = $2 where id = $1`, [
      sheet.drawingId,
      sheet.revisionId,
    ]);
    await client.query(
      `insert into drawing_revision_sheets
         (tenant_id, project_id, revision_id, file_sha256, page_no, width, height)
       values ($1, $2, $3, $4, 1, $5, $6)`,
      [tenantId, projectId, sheet.revisionId, sha, SHEET_SIZE.width, SHEET_SIZE.height],
    );
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
  return sheet;
}
