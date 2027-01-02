import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { createStub } from '../../../test/support/create-stub.js';
import { DEPLOYMENT_PROFILES } from '../../config/index.js';
import {
  assertSingleTenantInstallation,
  InstallationRefusedError,
  InstallationUnverifiedError,
  isSingleTenantProfile,
} from './installation-guard.js';

const answering = (answer: () => Promise<{ rows: unknown[] }>): pg.Pool =>
  createStub<pg.Pool>({ query: answer });
const reading = (tenants: string, acceptsMany: boolean, demo = false): pg.Pool =>
  answering(() => Promise.resolve({ rows: [{ tenants, accepts_many: acceptsMany, demo }] }));

describe('which profiles hold one tenant', () => {
  it('guards production only', () => {
    expect(DEPLOYMENT_PROFILES.filter(isSingleTenantProfile)).toEqual(['production']);
  });
});

describe('assertSingleTenantInstallation', () => {
  it.each(['none', 'one'])('accepts %s tenant', async (tenants) => {
    await expect(assertSingleTenantInstallation(reading(tenants, false))).resolves.toBeUndefined();
  });

  it.each([
    ['many', false, 'INSTALLATION_HAS_MANY_TENANTS'],
    ['many', true, 'INSTALLATION_HAS_MANY_TENANTS'],
    ['one', true, 'INSTALLATION_ACCEPTS_MANY_TENANTS'],
    ['none', true, 'INSTALLATION_ACCEPTS_MANY_TENANTS'],
  ])('refuses %s tenant(s) with accepts_many=%s as %s', async (tenants, acceptsMany, code) => {
    await expect(
      assertSingleTenantInstallation(reading(tenants, acceptsMany)),
    ).rejects.toMatchObject({ name: InstallationRefusedError.name, code });
  });

  it('refuses a database that holds the demo’s gates (AM-15)', async () => {
    await expect(assertSingleTenantInstallation(reading('one', false, true))).rejects.toMatchObject(
      { code: 'INSTALLATION_HOLDS_DEMO_DATA' },
    );
  });

  it.each([
    ['the query fails', answering(() => Promise.reject(new Error('down')))],
    ['there is no row', answering(() => Promise.resolve({ rows: [] }))],
    ['the answer is unknown', reading('several', false)],
  ])('fails closed when %s', async (_case, pool) => {
    await expect(assertSingleTenantInstallation(pool)).rejects.toBeInstanceOf(
      InstallationUnverifiedError,
    );
  });

  it('names the SQLSTATE and keeps the cause', async () => {
    const cause = Object.assign(new Error('permission denied'), { code: '42501' });
    const pool = answering(() => Promise.reject(cause));

    await expect(assertSingleTenantInstallation(pool)).rejects.toMatchObject({
      message: expect.stringContaining('(42501)') as unknown,
      cause,
    });
  });
});
