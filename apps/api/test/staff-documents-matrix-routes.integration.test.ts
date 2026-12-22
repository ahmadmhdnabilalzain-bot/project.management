import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  OTHER_TENANT,
  TENANT,
  admin,
  audits,
  call,
  craneRow,
  events,
  newType,
  patch,
  post,
  postgres,
  remove,
  resetSession,
  roleVersion,
  scalar,
  session,
  settingsColumn,
  startHarness,
  stopHarness,
  typeId,
} from './support/staff-documents-routes-harness.js';

// Writes to the required-documents matrix: versions, events, the law lock and the version lock.

beforeAll(startHarness);
afterAll(stopHarness);
beforeEach(resetSession);

describe('the matrix', () => {
  it('versions only the row role, audits and emits one event per write', async () => {
    const untouched = await roleVersion('rigger');
    const before = await roleVersion('crane_operator');
    const { row } = await craneRow();

    expect(row).toMatchObject({ reevaluation: { state: 'pending' }, origin: 'tenant' });
    expect((await roleVersion('crane_operator'))?.getTime()).toBeGreaterThan(
      before?.getTime() ?? 0,
    );
    const raised = await patch(`/requirements/${row.id}`, 1, { severity: 'blocking' });
    expect(raised.body).toMatchObject({ severity: 'blocking', rowVersion: 2 });
    const gone = await remove(`/requirements/${row.id}`, 2);
    expect(gone.body).toMatchObject({ active: false, rowVersion: 3 });

    expect(await events(row.id)).toEqual([
      { change: 'added', version: 1 },
      { change: 'severity_changed', version: 2 },
      { change: 'deactivated', version: 3 },
    ]);
    expect(await audits(row.id)).toEqual([
      'compliance.requirement_changed.added',
      'compliance.requirement_changed.severity_changed',
      'compliance.requirement_changed.deactivated',
    ]);
    expect(await roleVersion('rigger')).toEqual(untouched);
  });

  it('audits a note without re-evaluating, and ignores a repeat', async () => {
    const { row } = await craneRow();
    const version = await roleVersion('crane_operator');
    const path = `/requirements/${row.id}`;

    const noted = await patch(path, 1, { note: 'Site rule' });
    expect(noted.body.reevaluation).toBeUndefined();
    const repeat = await patch(path, 2, { note: 'Site rule' });
    expect(repeat.body.rowVersion).toBe(2);

    expect(await roleVersion('crane_operator')).toEqual(version);
    expect(await events(row.id)).toHaveLength(1);
    expect(await audits(row.id)).toHaveLength(2);
  });

  it('needs If-Match and refuses a stale one', async () => {
    const { row } = await craneRow();
    const path = `/requirements/${row.id}`;

    expect((await call('DELETE', path)).status).toBe(428);
    expect((await patch(path, 7, { severity: 'blocking' })).body.code).toBe('STALE_VERSION');
  });

  it('never relaxes or removes a row that states a law', async () => {
    const { rows } = await postgres.adminPool.query<{ id: string; row_version: number }>(
      `select id, row_version from document_requirement
        where tenant_id = $1 and basis = 'law' and severity = 'blocking' limit 1`,
      [TENANT],
    );
    const law = rows[0];
    if (law === undefined) throw new Error('The seed holds a blocking law row.');
    const path = `/requirements/${law.id}`;

    expect((await patch(path, law.row_version, { severity: 'advisory' })).body.code).toBe(
      'REQUIREMENT_LOCKED',
    );
    expect((await remove(path, law.row_version)).body.code).toBe('REQUIREMENT_LOCKED');
    expect(await events(law.id)).toHaveLength(1);
    expect(await audits(law.id)).toEqual([]);
  });

  it('refuses a duplicate, a bad reference and a company document on a role', async () => {
    const { type, row } = await craneRow();
    const same = {
      staffRoleId: row.staffRoleId,
      documentTypeId: type.id,
      severity: 'blocking',
      emirateProfile: 'any',
      appliesToRegime: 'any',
    };
    const company = await typeId('O-TRADE');

    expect((await post('/requirements', same)).body.code).toBe('REQUIREMENT_DUPLICATE');
    expect((await post('/requirements', { ...same, staffRoleId: randomUUID() })).body.code).toBe(
      'REFERENCE_INVALID',
    );
    expect((await post('/requirements', { ...same, documentTypeId: company })).body.code).toBe(
      'DOCUMENT_TYPE_NOT_APPLICABLE',
    );
    expect((await post('/requirements', { ...same, basis: 'law' })).status).toBe(400);
  });

  it('versions company rows apart from people', async () => {
    const people = await settingsColumn('requirements_changed_at');
    const companies = await settingsColumn('company_requirements_changed_at');
    const type = await post(
      '/document-types',
      newType('T-CO', { subjectKind: 'company', domain: 'company', statusCategory: 'none' }),
    );
    const base = {
      staffRoleId: null,
      documentTypeId: type.body.id,
      severity: 'advisory',
      emirateProfile: 'any',
    };
    const created = await post('/requirements', { ...base, appliesToRegime: 'any' });

    expect(created.status).toBe(201);
    expect(await settingsColumn('requirements_changed_at')).toEqual(people);
    expect((await settingsColumn('company_requirements_changed_at'))?.getTime()).toBeGreaterThan(
      companies?.getTime() ?? 0,
    );
    const narrowed = await patch(`/requirements/${created.body.id}`, 1, {
      appliesToRegime: 'expatriate',
    });
    expect(narrowed.body.code).toBe('DOCUMENT_TYPE_NOT_APPLICABLE');
  });

  it('keeps the row when the audit write fails', async () => {
    const { row } = await craneRow();
    const version = await roleVersion('crane_operator');
    session.failAudit = true;

    const reply = await patch(`/requirements/${row.id}`, 1, { severity: 'blocking' });

    expect(reply.status).toBe(500);
    expect(
      await scalar(`select severity as value from document_requirement where id = $1`, [row.id]),
    ).toBe('advisory');
    expect(await roleVersion('crane_operator')).toEqual(version);
    expect(await events(row.id)).toHaveLength(1);
  });

  it('waits for a reader of the role version before it writes', async () => {
    const { row } = await craneRow();
    const reader = await postgres.adminPool.connect();
    let settled = false;
    try {
      await reader.query('begin');
      await reader.query('select pg_advisory_xact_lock_shared(hashtextextended($1, 0))', [
        `pm.compliance.version:${TENANT}:role:${row.staffRoleId}`,
      ]);
      const write = patch(`/requirements/${row.id}`, 1, { severity: 'blocking' }).then((reply) => {
        settled = true;
        return reply;
      });
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(settled).toBe(false);
      await reader.query('commit');
      expect((await write).status).toBe(200);
    } finally {
      reader.release();
    }
  });

  it('hides another tenant row', async () => {
    const { row } = await craneRow();
    session.principal = admin(OTHER_TENANT);

    const reply = await patch(`/requirements/${row.id}`, 1, { severity: 'blocking' });

    expect(reply.status).toBe(404);
  });
});
