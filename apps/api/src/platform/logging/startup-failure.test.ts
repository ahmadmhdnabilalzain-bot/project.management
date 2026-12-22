import { describe, expect, it } from 'vitest';
import { ConfigValidationError } from '../../config/index.js';
import { reportStartupFailure } from './startup-failure.js';

const identity = { client: 'acme-build', version: 'v1.4.2', commit: 'abcdef1' };

function report(service: 'api' | 'relay' | 'worker', error: unknown) {
  const lines: string[] = [];
  reportStartupFailure(service, error, identity, {
    write: (line: string) => {
      lines.push(line);
    },
  });
  return lines;
}

describe('reportStartupFailure', () => {
  it.each(['api', 'relay', 'worker'] as const)(
    'writes one JSON line naming the %s process and the installation',
    (service) => {
      const lines = report(service, new Error('port in use'));

      expect(lines).toHaveLength(1);
      expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({
        level: 'fatal',
        service,
        ...identity,
        code: 'STARTUP_FAILED',
        message: 'startup failed',
        err: { message: 'port in use' },
      });
    },
  );

  it('keeps the readable list of configuration problems', () => {
    const lines = report('api', new ConfigValidationError([{ variable: 'PORT', problem: 'bad' }]));

    const line = JSON.parse(lines[0] ?? '{}') as { code: string; message: string };
    expect(line.code).toBe('CONFIG_INVALID');
    expect(line.message).toContain('PORT: bad');
  });

  it('keeps the password of a connection URL out, also from a nested cause', () => {
    const cause = new Error('redis://:hunter2@valkey:6379 refused');
    const error = new Error('amqp://svc:swordfish@broker down', { cause });

    const [line = ''] = report('worker', error);

    expect(line).toContain('valkey:6379');
    expect(line).not.toContain('hunter2');
    expect(line).not.toContain('swordfish');
  });
});
