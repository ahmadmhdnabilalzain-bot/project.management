import { describe, expect, it } from 'vitest';
import { createLogger, describeError, type LogLevel } from './logger';

describe('createLogger', () => {
  it('writes_one_json_object_with_timestamp_level_service_and_message', () => {
    const lines: { level: LogLevel; line: string }[] = [];
    const log = createLogger(
      { write: (level, line) => lines.push({ level, line }) },
      () => new Date('2026-01-02T03:04:05Z'),
    );

    log.warn('something degraded', { operation: 'persistLanguage' });

    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe('warn');
    expect(JSON.parse(lines[0]?.line ?? '')).toEqual({
      timestamp: '2026-01-02T03:04:05.000Z',
      level: 'warn',
      service: 'pm-web',
      message: 'something degraded',
      operation: 'persistLanguage',
    });
  });
});

describe('describeError', () => {
  it('keeps_the_code_and_cause_chain_but_not_the_stack', () => {
    const cause = new Error('socket closed');
    const error = Object.assign(new Error('call failed', { cause }), { code: 'API_NETWORK_ERROR' });

    const described = describeError(error);

    expect(described).toMatchObject({
      errorName: 'Error',
      errorCode: 'API_NETWORK_ERROR',
      cause: { errorMessage: 'socket closed' },
    });
    expect(JSON.stringify(described)).not.toContain('stack');
  });

  it('describes_non_error_values', () => {
    expect(describeError('boom')).toEqual({ errorMessage: 'boom' });
  });
});
