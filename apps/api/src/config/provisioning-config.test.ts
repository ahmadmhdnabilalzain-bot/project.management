import { describe, expect, it } from 'vitest';
import { loadProvisioningConfig } from './provisioning-config.js';

const MIGRATION_URL = 'postgres://pm_migrator:S3cure-pw@db.internal:5432/pm?sslmode=verify-full';
const ORIGIN = 'https://app.example.test';

describe('the configuration of the provisioning command', () => {
  it('reads the owner login and the web origin, and keeps them from the API configuration', () => {
    const read = loadProvisioningConfig({
      DATABASE_MIGRATION_URL: MIGRATION_URL,
      PUBLIC_ORIGIN: `${ORIGIN}/`,
      DATABASE_URL: 'x',
    });

    expect(read.ownerDatabaseUrl).toBe(MIGRATION_URL);
    expect(read.webOrigin).toBe(ORIGIN);
    // The API refuses to start with the owner's login, so its configuration is read without it.
    expect(read.apiEnvironment).toEqual({ PUBLIC_ORIGIN: `${ORIGIN}/`, DATABASE_URL: 'x' });
  });

  it.each(['DATABASE_MIGRATION_URL', 'PUBLIC_ORIGIN'])('names %s when it is missing', (name) => {
    const environment = {
      DATABASE_MIGRATION_URL: MIGRATION_URL,
      PUBLIC_ORIGIN: ORIGIN,
      [name]: undefined,
    };

    expect(() => loadProvisioningConfig(environment)).toThrow(name);
  });

  it('refuses the owner login without verified TLS in production, unless opted out', () => {
    const environment = {
      DATABASE_MIGRATION_URL: MIGRATION_URL.replace('?sslmode=verify-full', ''),
      PUBLIC_ORIGIN: ORIGIN,
    };

    expect(() => loadProvisioningConfig(environment)).toThrow(
      /DATABASE_MIGRATION_URL: must use verified TLS/,
    );
    expect(() =>
      loadProvisioningConfig({ ...environment, DATABASE_ALLOW_PLAINTEXT: 'true' }),
    ).not.toThrow();
    expect(() =>
      loadProvisioningConfig({ ...environment, DEPLOYMENT_PROFILE: 'demo' }),
    ).not.toThrow();
  });

  it('never repeats a value in its refusal', () => {
    expect(() =>
      loadProvisioningConfig({ DATABASE_MIGRATION_URL: 'S3cure-pw', PUBLIC_ORIGIN: ORIGIN }),
    ).toThrow(expect.not.stringContaining('S3cure-pw') as string);
  });
});
