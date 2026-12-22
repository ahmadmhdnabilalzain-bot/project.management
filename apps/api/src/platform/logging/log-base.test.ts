/** The stamp's keys are reserved on every logger (RULINGS §15). */
import { describe, expect, it } from 'vitest';
import { createCapturingLogger } from '../../../test/support/capturing-logger.js';
import { createProcessLogger } from '../../processes/process-runtime.js';

const installation = { client: 'acme-build', version: '1.2.3', commit: 'abcdef1' };
const forged = { service: 'events-operator', client: 'other', version: 7, commit: 'fffffff' };

function apiLogger() {
  const { logger, lastRaw } = createCapturingLogger();
  return { logger, raw: lastRaw };
}

function processLogger() {
  const lines: string[] = [];
  const logger = createProcessLogger({ logLevel: 'info', ...installation }, 'worker', {
    write: (line: string) => {
      lines.push(line);
    },
  });
  return { logger, raw: () => lines.at(-1) ?? '' };
}

describe.each([
  ['api', apiLogger],
  ['worker', processLogger],
])('the reserved keys of the %s logger', (service, create) => {
  const stamp = { service, ...installation };

  it('cannot be written over by a log object, which keeps its values under other names', () => {
    const { logger, raw } = create();

    logger.info({ ...forged }, 'x');

    expect(JSON.parse(raw())).toMatchObject({
      ...stamp,
      loggedService: 'events-operator',
      loggedClient: 'other',
      loggedVersion: 7,
      loggedCommit: 'fffffff',
    });
  });

  it('cannot be written over by a child binding, nor by an object logged on a child', () => {
    const { logger, raw } = create();

    logger.child({ ...forged }).info('x');
    expect(JSON.parse(raw())).toMatchObject(stamp);
    expect(raw()).not.toContain('other');

    logger.child({ module: 'm' }).info({ ...forged }, 'y');
    expect(JSON.parse(raw())).toMatchObject({ ...stamp, module: 'm', loggedClient: 'other' });
  });

  it('appear once when the value repeats the stamp', () => {
    const { logger, raw } = create();

    logger.info({ service, commit: installation.commit }, 'x');

    expect(raw().match(/"service":/g)).toHaveLength(1);
    expect(raw().match(/"commit":/g)).toHaveLength(1);
    expect(raw()).not.toContain('logged');
  });
});
