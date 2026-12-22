import { describe, expect, it } from 'vitest';
import { parseRepublishArguments, runRepublish } from './republish-process.js';

const REQUIRED = ['--consumer', 'notifications.plan', '--since', '2027-01-31T08:00:00Z'];
const NOW = new Date('2027-02-02T00:00:00Z');
const parse = (argv: readonly string[]) => parseRepublishArguments(argv, NOW);

describe('the republish arguments', () => {
  it('are a dry run unless --execute is given', () => {
    expect(parse(REQUIRED)).toEqual({
      consumer: 'notifications.plan',
      since: new Date('2027-01-31T08:00:00Z'),
      execute: undefined,
    });
    expect(parse([...REQUIRED, '--reason', 'rollback']).execute).toBeUndefined();
  });

  it('send with --execute and a reason, up to --until', () => {
    const args = parse([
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
    expect(() => parse(argv)).toThrow(problem);
  });

  it('refuse a start in the future when no end is given', () => {
    const before = new Date('2027-01-31T07:59:59Z');
    expect(() => parseRepublishArguments(REQUIRED, before)).toThrow('--since is in the future');
    const bounded = [...REQUIRED, '--until', '2027-02-01T08:00:00Z'];
    expect(() => parseRepublishArguments(bounded, before)).not.toThrow();
  });

  it('exit with 2 before anything is read or connected to', async () => {
    const past = ['--consumer', 'a', '--since', '2020-01-31T08:00:00Z', '--execute'];
    await expect(runRepublish(() => [], past)).resolves.toBe(2);
  });

  it('exit with 2 for a --since in the future', async () => {
    const future = ['--consumer', 'a', '--since', '2999-01-01T00:00:00Z'];
    await expect(runRepublish(() => [], future)).resolves.toBe(2);
  });
});
