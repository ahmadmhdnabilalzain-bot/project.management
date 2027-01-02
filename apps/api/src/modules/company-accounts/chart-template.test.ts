import { buildChart } from '@pm/ledger';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_TYPES, CONTROL_KINDS } from './books.schema.js';
import { CONSTRUCTION_CHART } from './chart-template.js';

describe('the construction chart', () => {
  it('is a chart the ledger accepts', () => {
    expect(() => buildChart(CONSTRUCTION_CHART)).not.toThrow();
  });

  it('has each control account a company needs', () => {
    const controls = new Set(CONSTRUCTION_CHART.map((account) => account.control));

    for (const kind of CONTROL_KINDS) expect(controls).toContain(kind);
  });

  it('uses only the types the table takes, and asks a project of every project cost', () => {
    for (const account of CONSTRUCTION_CHART) {
      expect(ACCOUNT_TYPES).toContain(account.type);
      expect(account.requiresProject ?? false).toBe(account.code.startsWith('5'));
    }
  });
});
