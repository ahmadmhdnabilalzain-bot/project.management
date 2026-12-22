import { describe, expect, it } from 'vitest';
import type { DescribeRecords } from '../ports.js';
import { createRecordDescribers } from './record-describers.js';

const describeNothing: DescribeRecords = () => Promise.resolve(new Map());

describe('createRecordDescribers', () => {
  it('gives each registered record type its port', () => {
    const describers = createRecordDescribers(['submittal'], [['submittal', describeNothing]]);
    expect(describers.get('submittal')).toBe(describeNothing);
  });

  it('refuses start-up for a registered record type with no describer, naming every one', () => {
    expect(() =>
      createRecordDescribers(['submittal', 'rfi', 'ncr'], [['submittal', describeNothing]]),
    ).toThrow('Record types with no describer: ncr, rfi');
  });

  it('refuses two describers for one record type', () => {
    expect(() =>
      createRecordDescribers(
        [],
        [
          ['rfi', describeNothing],
          ['rfi', describeNothing],
        ],
      ),
    ).toThrow('Two describers for record type "rfi"');
  });

  it('refuses a port that is no visibility check', () => {
    const ports: [string, never][] = [['rfi', undefined as never]];
    expect(() => createRecordDescribers(['rfi'], ports)).toThrow(/no visibility check.*rfi/);
  });
});
