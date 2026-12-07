import { describe, expect, it } from 'vitest';
import { classifyPublishError, PublishTimeoutError } from './publish-errors.js';

const withCode = (code: string): Error => Object.assign(new Error('socket'), { code });
const reply = (message: string): Error => Object.assign(new Error(message), { name: 'ReplyError' });
const named = (name: string, message = 'x'): Error => Object.assign(new Error(message), { name });

describe('classifyPublishError: transport (refund, stop the batch)', () => {
  it.each([
    'ECONNREFUSED',
    'ECONNRESET',
    'ECONNABORTED',
    'EPIPE',
    'ETIMEDOUT',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'ENOTFOUND',
    'EAI_AGAIN',
  ])('socket error %s', (code) => {
    expect(classifyPublishError(withCode(code))).toBe('transport');
  });

  it('ioredis MaxRetriesPerRequestError', () => {
    expect(classifyPublishError(named('MaxRetriesPerRequestError'))).toBe('transport');
  });

  it('a command on a closed connection', () => {
    expect(classifyPublishError(new Error('Connection is closed.'))).toBe('transport');
  });

  it('the relay publish timeout', () => {
    expect(classifyPublishError(new PublishTimeoutError())).toBe('transport');
  });

  it.each([
    'LOADING Valkey is loading the dataset in memory',
    'READONLY You cannot write against a read only replica.',
    'OOM command not allowed when used memory > maxmemory.',
    'CLUSTERDOWN The cluster is down',
    'TRYAGAIN Multiple keys request during rehashing of slot',
    'MASTERDOWN Link with MASTER is down',
  ])('Valkey reply %s', (message) => {
    expect(classifyPublishError(reply(message))).toBe('transport');
  });
});

describe('classifyPublishError: permanent (no refund, the row is quarantined)', () => {
  it('a TypeError from serialisation', () => {
    expect(classifyPublishError(new TypeError('Do not know how to serialize a BigInt'))).toBe(
      'permanent',
    );
  });

  it('a RangeError, such as an oversized payload', () => {
    expect(classifyPublishError(new RangeError('Invalid string length'))).toBe('permanent');
  });

  it('a Valkey reply that rejects the command itself', () => {
    expect(classifyPublishError(reply('ERR unknown command'))).toBe('permanent');
    expect(classifyPublishError(reply('WRONGTYPE Operation against a key'))).toBe('permanent');
    expect(classifyPublishError(reply('NOPERM this user has no permissions'))).toBe('permanent');
  });

  it('a reply whose text only mentions a transient word later on', () => {
    expect(classifyPublishError(reply('ERR the LOADING word is in the middle'))).toBe('permanent');
  });

  it('an error that merely has the right class name but is not a reply', () => {
    expect(classifyPublishError(named('SomethingElse', 'LOADING x'))).toBe('permanent');
  });

  it('an unknown errno and non-error values', () => {
    expect(classifyPublishError(withCode('EACCES'))).toBe('permanent');
    expect(classifyPublishError('boom')).toBe('permanent');
    expect(classifyPublishError(undefined)).toBe('permanent');
    expect(classifyPublishError(null)).toBe('permanent');
  });
});
