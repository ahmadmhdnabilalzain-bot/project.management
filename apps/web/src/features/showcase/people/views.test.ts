import { describe, expect, it } from 'vitest';
import gcRegister from './data/register-gc-ironbark.json';
import mepRegister from './data/register-mep-palmcool.json';
import facts from './data/facts.json';
import { buildSummary } from './summary';
import { loadPeopleView } from './views';

const workers = [...gcRegister.workers, ...mepRegister.workers];
const withoutNames = facts.companies.filter((company) =>
  [
    'developer',
    'pmc',
    'cost_consultant',
    'lead_consultant',
    'design_subconsultant',
    'supervision_consultant',
    'mep_consultant',
  ].includes(company.partyType),
);

describe('the counts file', () => {
  it('is what the rules make of the two registers', async () => {
    const summary = buildSummary(workers, facts.companies, facts.mainContractorId);

    await expect(`${JSON.stringify(summary, null, 2)}\n`).toMatchFileSnapshot('data/summary.json');
  });

  it('counts every person of the site in lines of five or more', () => {
    const summary = buildSummary(workers, facts.companies, facts.mainContractorId);

    expect(summary.deployed).toBeGreaterThan(150);
    expect(summary.groups.every((group) => group.deployed >= 5)).toBe(true);
  });
});

describe('a developer or a consultant', () => {
  it('is every such company of the demo', () => {
    expect(withoutNames.map((company) => company.id)).toContain('dev-cedar-plateau');
    expect(withoutNames.length).toBeGreaterThanOrEqual(6);
  });

  it.each(withoutNames.map((company) => company.id))(
    '%s loads no worker’s name, number or record',
    async (companyId) => {
      const view = await loadPeopleView(companyId);
      const loaded = JSON.stringify(view);

      expect(view.register).toBeNull();
      // A document number is 999-<kind>-<worker id>, so no id means no number.
      expect(loaded).not.toContain('wrk-');
      for (const worker of workers) {
        expect(loaded).not.toContain(worker.name);
        expect(loaded).not.toContain(worker.nameAr);
      }
    },
  );

  it('reads its own staff with their documents, the chart and the counts', async () => {
    const view = await loadPeopleView('dev-cedar-plateau');

    expect(view.ownStaff.length).toBeGreaterThan(0);
    expect(view.ownStaff.some((person) => person.documents.length > 0)).toBe(true);
    expect(view.chart.length).toBeGreaterThan(50);
    expect(view.summary.groups.length).toBeGreaterThan(5);
  });
});

describe('a main contractor', () => {
  it('reads the register of the people it holds and no other', async () => {
    const view = await loadPeopleView('mep-palmcool');

    expect(view.register?.workers.length).toBeGreaterThan(0);
    expect(new Set(view.register?.workers.map((worker) => worker.companyId))).toEqual(
      new Set(['mep-palmcool']),
    );
  });
});
