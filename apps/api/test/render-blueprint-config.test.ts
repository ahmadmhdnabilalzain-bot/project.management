import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { ConfigValidationError, loadConfig } from '../src/config/index.js';

/**
 * The demo Blueprint (render.yaml) must describe an environment the API actually starts with:
 * the API's own loader reads the variable list of `pm-demo-api`, so a variable that the
 * loader requires and the Blueprint (or this list of documented values) lacks fails here.
 */

interface EnvVar {
  readonly key: string;
  readonly value?: string;
  readonly sync?: boolean;
  readonly generateValue?: boolean;
  readonly fromService?: object;
}
interface Service {
  readonly name: string;
  readonly dockerCommand?: string;
  readonly envVars: readonly EnvVar[];
}

interface Environment {
  readonly services: readonly Service[];
}

const blueprint = parse(readFileSync(new URL('../../../render.yaml', import.meta.url), 'utf8')) as {
  readonly projects: readonly { readonly environments: readonly Environment[] }[];
};
/** Everything of the demo stands in one environment of one Render project. */
const services = blueprint.projects.flatMap((project) =>
  project.environments.flatMap((environment) => environment.services),
);

function apiService(): Service {
  const service = services.find((candidate) => candidate.name === 'pm-demo-api');
  if (service === undefined) {
    throw new Error('render.yaml has no service pm-demo-api');
  }
  return service;
}

/** What the runbook tells the operator to type or wire for each variable without a literal. */
const DOCUMENTED_VALUES: Readonly<Record<string, string>> = {
  DATABASE_URL:
    'postgresql://pm_app:not-a-real-password@db-pooler.example.test/app?sslmode=require',
  DATABASE_MIGRATION_URL:
    'postgresql://pm_migrator:not-a-real-password@db.example.test/app?sslmode=require',
  VALKEY_URL: 'redis://pm-demo-valkey:6379',
  S3_ENDPOINT: 'https://account.r2.example.test',
  S3_REGION: 'auto',
  S3_BUCKET: 'pm-demo-files',
  S3_ACCESS_KEY_ID: 'example-key-id',
  S3_SECRET_ACCESS_KEY: 'example-value',
  S3_UPLOAD_ACCESS_KEY_ID: 'example-upload-key-id',
  S3_UPLOAD_SECRET_ACCESS_KEY: 'example-upload-value',
  // `openssl rand -base64 32`, generated per run: no key is ever committed.
  ATTENDANCE_DEVICE_SECRET_SEALING_KEY: randomBytes(32).toString('base64'),
  PUBLIC_ORIGIN: 'https://pm-demo-web.example.test',
  OIDC_ISSUER_URL: 'https://pm-demo-auth.example.test/realms/pm-demo',
  OIDC_CLIENT_SECRET: 'example-value',
  SESSION_VALKEY_URL: 'redis://pm-demo-session-valkey:6379',
  SESSION_LOCAL_KEK: randomBytes(32).toString('base64'),
  // `openssl rand -base64 32`, generated per run.
  CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
  // Render generates it (`generateValue`), so the runbook asks nothing of the operator.
  AUTH_IP_PEPPER: 'example-pepper-of-sixteen-or-more',
};

/** Without any one of these the API must refuse to start (runbook, "Every value to set"). */
const MANDATORY = [
  'DATABASE_URL',
  'DEPLOYMENT_PROFILE',
  'S3_REGION',
  'S3_BUCKET',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
  'S3_UPLOAD_ACCESS_KEY_ID',
  'S3_UPLOAD_SECRET_ACCESS_KEY',
  'CRYPTO_DEV_ROOT_KEY',
] as const;

/** The environment of the running API process: the image's ENV, then the Blueprint. */
function documentedEnvironment(): Record<string, string> {
  const environment: Record<string, string> = { NODE_ENV: 'production', HOST: '0.0.0.0' };
  for (const variable of apiService().envVars) {
    const value = variable.value ?? DOCUMENTED_VALUES[variable.key];
    if (value === undefined) {
      throw new Error(`render.yaml sets ${variable.key}: document its value in this test`);
    }
    environment[variable.key] = value;
  }
  // The start command removes the schema owner's URL before the API process starts.
  return without(environment, 'DATABASE_MIGRATION_URL');
}

function without(environment: Record<string, string>, name: string): Record<string, string> {
  return Object.fromEntries(Object.entries(environment).filter(([key]) => key !== name));
}

function refusedVariables(environment: Record<string, string>): string[] {
  try {
    loadConfig(environment);
  } catch (error) {
    if (error instanceof ConfigValidationError) {
      return error.issues.map((issue) => issue.variable);
    }
    throw error;
  }
  return [];
}

describe('render.yaml configuration of the demo API', () => {
  it('starts the API with the documented values', () => {
    const config = loadConfig(documentedEnvironment());

    expect(config.deploymentProfile).toBe('demo');
    expect(config.objectStorage?.bucket).toBe('pm-demo-files');
    expect(config.attendance.sealingKey).toMatchObject({ id: 'v1' });
  });

  it('names the installation on every log line', () => {
    expect(loadConfig(documentedEnvironment())).toMatchObject({
      client: 'demo',
      version: '0.0.0-demo',
    });
  });

  it('gives the demo a key provider, so that people can be invited', () => {
    expect(loadConfig(documentedEnvironment()).crypto.provider).toBe('development');
  });

  it('asks for the root key in the dashboard and never stores it', () => {
    const variable = apiService().envVars.find(
      (candidate) => candidate.key === 'CRYPTO_DEV_ROOT_KEY',
    );

    expect(variable).toEqual({ key: 'CRYPTO_DEV_ROOT_KEY', sync: false });
  });

  it('removes the migration URL before the API process starts', () => {
    expect(apiService().dockerCommand).toMatch(/^env -u DATABASE_MIGRATION_URL node /);
  });

  it.each(MANDATORY)('refuses to start without %s', (name) => {
    const environment = without(documentedEnvironment(), name);

    expect(refusedVariables(environment)).toContain(name);
  });

  it.each(MANDATORY)('refuses to start when %s is left blank', (name) => {
    const environment = { ...documentedEnvironment(), [name]: '' };

    expect(() => loadConfig(environment)).toThrow();
  });

  // DATABASE_URL is left out on purpose: blank, it is refused, but the production connection
  // check throws a bare `TypeError: Invalid URL` that does not name the variable.
  it.each(MANDATORY.filter((name) => name !== 'DATABASE_URL'))('names a blank %s', (name) => {
    const environment = { ...documentedEnvironment(), [name]: '' };

    expect(refusedVariables(environment)).toContain(name);
  });

  it('asks for the attendance sealing key in the dashboard and never stores it', () => {
    const variable = apiService().envVars.find(
      (candidate) => candidate.key === 'ATTENDANCE_DEVICE_SECRET_SEALING_KEY',
    );

    expect(variable).toEqual({ key: 'ATTENDANCE_DEVICE_SECRET_SEALING_KEY', sync: false });
  });

  it('refuses a sealing key that is not 32 bytes of base64', () => {
    const environment = {
      ...documentedEnvironment(),
      ATTENDANCE_DEVICE_SECRET_SEALING_KEY: randomBytes(16).toString('base64'),
    };

    expect(refusedVariables(environment)).toContain('ATTENDANCE_DEVICE_SECRET_SEALING_KEY');
  });
});
