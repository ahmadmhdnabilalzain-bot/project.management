import { testConfig } from '../../test/support/attachments-fixtures.js';
import { describe, expect, it } from 'vitest';
import { loadConfig } from './load-config.js';
import { loadRelayConfig } from './process-config.js';

const api = (value: string) => () =>
  loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgres://pm_app:pw-fixture@localhost:5432/pm?sslmode=verify-full',
    MODULES_DISABLED: value,
  });

const relay = (value: string) => () =>
  loadRelayConfig({
    NODE_ENV: 'test',
    VALKEY_URL: 'rediss://localhost:6379',
    EVENTS_RELAY_DATABASE_URL: 'postgres://pm_relay:pw@localhost:5432/pm?sslmode=verify-full',
    EVENTS_SIGNING_KEY_ID: 'k1',
    EVENTS_SIGNING_PRIVATE_KEY: 'key',
    MODULES_DISABLED: value,
  });

describe('MODULES_DISABLED', () => {
  it.each([
    ['API', api],
    ['relay', relay],
  ])('is read by the %s', (_name, load) => {
    expect(load('quality, attendance, payroll')().moduleSwitches.disabled).toEqual([
      'attendance',
      'payroll',
      'quality',
      'regulations',
    ]);
    expect(load('')().moduleSwitches.disabled).toEqual(['regulations']);
  });

  it.each([
    ['qualty', /MODULES_DISABLED: "qualty" is not a module/],
    ['tenancy', /MODULES_DISABLED: "tenancy" is a core module/],
    ['document-control', /MODULES_DISABLED: "quality" requires "document-control"/],
  ])('stops start-up for "%s", naming the variable and the reason', (value, message) => {
    expect(api(value)).toThrow(message);
    expect(relay(value)).toThrow(message);
  });

  it('is reported with the other configuration problems, not after them', () => {
    expect(() => loadConfig({ NODE_ENV: 'test', MODULES_DISABLED: 'qualty' })).toThrow(
      /DATABASE_URL[\s\S]*MODULES_DISABLED|MODULES_DISABLED[\s\S]*DATABASE_URL/,
    );
  });
});

describe('MODULES_ENABLED', () => {
  it('switches a module that is off by default on', () => {
    expect(testConfig({ MODULES_ENABLED: 'regulations' }).moduleSwitches.disabled).toEqual([]);
  });

  it('stops start-up for a module that cannot be named there', () => {
    expect(() => testConfig({ MODULES_ENABLED: 'quality' })).toThrow(
      /"quality" is not a module that is off by default/,
    );
  });
});
