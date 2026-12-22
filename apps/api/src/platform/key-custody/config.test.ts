import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadKeyGuardConfig } from './config.js';

const caFile = path.join(mkdtempSync(path.join(tmpdir(), 'pm-guard-ca-')), 'ca.crt');
writeFileSync(caFile, 'certificate');
const environment = {
  KEY_STORE_URL: 'https://key-store:8200',
  KEY_STORE_CA_FILE: caFile,
  KEY_STORE_BACKUP_TOKEN_FILE: '/run/token',
  KEY_BACKUP_DIR: '/backups',
  KEY_ALERT_RECIPIENTS: 'one@example.test, two@example.test',
  SMTP_HOST: 'smtp.example.test',
  SMTP_FROM: 'alerts@example.test',
};

describe('key guard configuration', () => {
  it('has the 26-hour limit and a daily backup by default', () => {
    const config = loadKeyGuardConfig(environment);
    expect(config.backup).toMatchObject({ intervalHours: 24, maxAgeHours: 26 });
    expect(config.alerts.recipients).toEqual(['one@example.test', 'two@example.test']);
  });

  it.each([
    ['no recipient', { KEY_ALERT_RECIPIENTS: '' }, 'KEY_ALERT_RECIPIENTS'],
    ['a store over plain HTTP', { KEY_STORE_URL: 'http://key-store:8200' }, 'KEY_STORE_URL'],
    ['a user without a password', { SMTP_USERNAME: 'x' }, 'SMTP_PASSWORD'],
    ['a limit no backup can meet', { KEY_BACKUP_MAX_AGE_HOURS: '24' }, 'KEY_BACKUP_MAX_AGE_HOURS'],
  ])('refuses %s', (_, change, variable) => {
    expect(() => loadKeyGuardConfig({ ...environment, ...change })).toThrow(variable);
  });

  it.each([
    ['KEY_STORE_CA_FILE', '/nowhere/private-path.crt'],
    ['KEY_STORE_URL', 'http://private-host:8200'],
    ['KEY_ALERT_RECIPIENTS', 'private-person-without-domain'],
    ['SMTP_FROM', 'private-sender'],
    ['SMTP_PORT', 'private-port'],
    ['SMTP_SECURE', 'private-flag'],
  ])('names %s and never its value when it is wrong', (variable, value) => {
    const load = () => loadKeyGuardConfig({ ...environment, [variable]: value });
    expect(load).toThrow(variable);
    expect(load).not.toThrow(/private-/);
  });
});
