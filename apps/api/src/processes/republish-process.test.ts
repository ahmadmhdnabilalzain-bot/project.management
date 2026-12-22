import { describe, expect, it } from 'vitest';
import { parseRepublishArguments, runRepublish } from './republish-process.js';

const REQUIRED = ['--consumer', 'notifications.plan', '--since', '2027-01-31T08:00:00Z'];

describe('the republish arguments', () => {
  it('are a dry run unless --execute is given', () => {
    expect(parseRepublishArguments(REQUIRED)).toEqual({
      consumer: 'notifications.plan',
      since: new Date('2027-01-31T08:00:00Z'),
      execute: undefined,
    });
    expect(parseRepublishArguments([...REQUIRED, '--reason', 'rollback']).execute).toBeUndefined();
  });

  it('send with --execute and a reason, up to --until', () => {
    const args = parseRepublishArguments([
      ...REQUIRED,
      '--until',
      '2027-02-01T08:00:00+04:00',
      '--execute',
      '--reason',
      'consumer-added',
    ]);

    expect(args.execute).toEqual({ reason: 'consumer-added' });
    expect(args.until).toEqual(new Date('2027-02-01T04:00:00Z'));
  });

  it.each([
    ['no consumer', ['--since', '2027-01-31T08:00:00Z'], 'required'],
    ['no start', ['--consumer', 'notifications.plan'], 'required'],
    ['a time without an offset', ['--consumer', 'a', '--since', '2027-01-31T08:00:00'], 'a time'],
    ['a date alone', ['--consumer', 'a', '--since', '2027-01-31'], 'a time'],
    ['an empty window', [...REQUIRED, '--until', '2027-01-31T08:00:00Z'], 'before'],
    ['--execute without a reason', [...REQUIRED, '--execute'], 'needs --reason'],
    ['a free-text reason', [...REQUIRED, '--execute', '--reason', 'because'], 'one of'],
    ['an unknown flag', [...REQUIRED, '--all'], 'Unknown option'],
    ['a positional', [...REQUIRED, 'notifications.other'], 'positional'],
  ])('refuse %s', (_what, argv, problem) => {
    expect(() => parseRepublishArguments(argv)).toThrow(problem);
  });

  it('exit with 2 before anything is read or connected to', async () => {
    await expect(runRepublish(() => [], [...REQUIRED, '--execute'])).resolves.toBe(2);
  });
});
