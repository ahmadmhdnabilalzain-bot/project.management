import { VARIATION_STATUSES } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { actionsOf, isEditable, isProposalComplete, type ProposalFacts } from './lifecycle.js';

describe('what a status allows', () => {
  it.each(VARIATION_STATUSES)('offers edit exactly when %s is editable', (status) => {
    expect(actionsOf(status, { submittedAt: null }).includes('edit')).toBe(isEditable(status));
  });

  it('offers nothing once withdrawn, and one early warning at most', () => {
    expect(actionsOf('withdrawn', { submittedAt: null })).toEqual([]);
    expect(actionsOf('notified', { submittedAt: null })).not.toContain('serve_early_warning');
    expect(actionsOf('draft', { submittedAt: null })).toContain('serve_early_warning');
    expect(actionsOf('draft', { submittedAt: new Date() })).not.toContain('serve_early_warning');
  });
});

describe('a complete proposal', () => {
  const none: ProposalFacts = {
    hasCost: false,
    quoted: false,
    valuationBasis: null,
    timeEffectDaysClaimed: null,
    affectsCompletion: false,
  };

  it.each([
    ['nothing said', {}, false],
    ['a price without a quotation', { hasCost: true, valuationBasis: 'daywork' }, false],
    ['a quotation without a basis', { hasCost: true, quoted: true }, false],
    ['a quotation and a basis', { hasCost: true, quoted: true, valuationBasis: 'daywork' }, true],
    ['days and no cost', { timeEffectDaysClaimed: 0 }, true],
    ['an effect on completion and no cost', { affectsCompletion: true }, true],
  ])('%s', (_name, facts, complete) => {
    expect(isProposalComplete({ ...none, ...facts })).toBe(complete);
  });
});
