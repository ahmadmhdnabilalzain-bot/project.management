import { describe, expect, it } from 'vitest';
import { contractRow } from '../../test/fake-contracts';
import { registerRows } from './register-rows';

const MAIN = contractRow({ id: 'main', reference: 'C-2', title: 'Main works' });
const LIFTS = contractRow({
  id: 'lifts',
  reference: 'C-1',
  title: 'Lifts',
  kind: 'subcontract',
  parentContractId: 'main',
  parties: [],
});
const PANELS = contractRow({
  id: 'panels',
  reference: 'C-0',
  kind: 'supply',
  parentContractId: 'lifts',
  title: null,
  parties: [],
});
const DESIGN = contractRow({
  id: 'design',
  reference: 'C-3',
  kind: 'consultancy',
  title: 'Design',
});
const ALL = [PANELS, LIFTS, MAIN, DESIGN];

const shown = (rows: ReturnType<typeof registerRows>) =>
  rows.map(({ contract, depth }) => `${contract.id}:${String(depth)}`);

describe('the rows of the register', () => {
  it('put_each_contract_under_its_parent_in_reference_order', () => {
    expect(shown(registerRows(ALL, {}))).toEqual(['main:0', 'lifts:1', 'panels:2', 'design:0']);
  });

  it('keep_a_contract_whose_parent_is_not_in_the_list', () => {
    expect(shown(registerRows([LIFTS], {}))).toEqual(['lifts:0']);
  });

  it.each([
    ['a reference', { q: 'c-1' }, ['lifts:0']],
    ['a title', { q: 'main WORKS' }, ['main:0']],
    ['a company', { q: 'gulf build' }, ['main:0', 'design:0']],
    ['a company in Arabic', { q: 'الخليج' }, ['main:0', 'design:0']],
    ['a kind', { kind: 'subcontract' as const }, ['lifts:0']],
    ['one company', { company: MAIN.parties[0]?.participantId }, ['main:0', 'design:0']],
  ])('are_flat_when_narrowed_by_%s', (_label, view, expected) => {
    expect(shown(registerRows(ALL, view))).toEqual(expected);
  });
});
