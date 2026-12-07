import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import { A, startTenancyDatabase, type TenancyDatabase } from './support/tenancy-database.js';
import {
  contextA,
  organisationsOn,
  participantsOn,
  unique,
} from './support/tenancy-integrity-harness.js';

const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;

let fixture: TenancyDatabase;
let adminPool: TenancyDatabase['adminPool'];
let serial: Database;

beforeAll(async () => {
  fixture = await startTenancyDatabase();
  adminPool = fixture.adminPool;
  serial = fixture.database;
});

afterAll(async () => {
  await fixture.stop();
});

describe('organisation PATCH, identity and party types', () => {
  it('leaves omitted fields alone and clears a field set to null', async () => {
    const created = await organisationsOn(serial).create(contextA, {
      legalNameEn: unique('Patch'),
      legalNameAr: 'اسم',
      trn: '100000000000003',
      emirate: 'dubai',
      partyTypes: ['developer'],
    });

    const renamed = await organisationsOn(serial).update(contextA, created.id, {
      legalNameEn: 'Renamed',
      expectedVersion: created.version,
    });
    expect(renamed).toMatchObject({
      legalNameEn: 'Renamed',
      legalNameAr: 'اسم',
      trn: '100000000000003',
      emirate: 'dubai',
      partyTypes: ['developer'],
    });

    const cleared = await organisationsOn(serial).update(contextA, created.id, {
      legalNameAr: null,
      expectedVersion: renamed.version,
    });
    expect(cleared).toMatchObject({
      legalNameAr: null,
      legalNameEn: 'Renamed',
      trn: '100000000000003',
    });
  });

  it('a trade licence number is unique per emirate among live organisations (409)', async () => {
    const licence = unique('LIC');
    const base = { partyTypes: ['main_contractor' as const], tradeLicenceNo: licence };
    const first = await organisationsOn(serial).create(contextA, {
      ...base,
      legalNameEn: unique('Lic'),
      emirate: 'dubai',
    });

    await expect(
      organisationsOn(serial).create(contextA, {
        ...base,
        legalNameEn: unique('Lic'),
        emirate: 'dubai',
      }),
    ).rejects.toMatchObject({ rule: 'DUPLICATE', code: 'CONFLICT', status: HTTP_CONFLICT });
    await expect(
      organisationsOn(serial).create(contextA, {
        ...base,
        legalNameEn: unique('Lic'),
        emirate: 'sharjah',
      }),
    ).resolves.toBeDefined();
    const other = await organisationsOn(serial).create(contextA, {
      ...base,
      tradeLicenceNo: unique('LIC'),
      legalNameEn: unique('Lic'),
      emirate: 'dubai',
    });
    await expect(
      organisationsOn(serial).update(contextA, other.id, {
        tradeLicenceNo: licence,
        expectedVersion: other.version,
      }),
    ).rejects.toMatchObject({ rule: 'DUPLICATE', status: HTTP_CONFLICT });

    await adminPool.query('update organisations set deleted_at = now() where id = $1', [first.id]);
    await expect(
      organisationsOn(serial).update(contextA, other.id, {
        tradeLicenceNo: licence,
        expectedVersion: other.version,
      }),
    ).resolves.toBeDefined();
  });

  it('organisations without a licence number are not constrained', async () => {
    const make = () =>
      organisationsOn(serial).create(contextA, {
        legalNameEn: unique('NoLic'),
        partyTypes: ['supplier'],
        emirate: 'dubai',
      });

    await make();
    await expect(make()).resolves.toBeDefined();
  });

  it('invite refuses a party type the organisation does not declare (422 VALIDATION_FAILED)', async () => {
    const organisation = await organisationsOn(serial).create(contextA, {
      legalNameEn: unique('Only contractor'),
      partyTypes: ['main_contractor'],
    });

    await expect(
      participantsOn(serial).invite(contextA, {
        projectId: A.project,
        organisationId: organisation.id,
        partyType: 'lead_consultant',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: HTTP_UNPROCESSABLE });
  });
});
