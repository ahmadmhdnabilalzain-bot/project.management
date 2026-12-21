import { describe, expect, it } from 'vitest';
import { WorkflowRuleError } from './errors.js';
import { definition, serial, step } from './fixtures.js';
import { definitionHash, validateDefinition } from './validate-definition.js';

function issuesOf(raw: unknown, options?: Parameters<typeof validateDefinition>[1]): string[] {
  try {
    validateDefinition(raw, options);
  } catch (error) {
    if (error instanceof WorkflowRuleError) {
      expect(error.code).toBe('TEMPLATE_INVALID');
      expect(error.status).toBe(422);
      return error.issues.map((issue) => `${issue.path}: ${issue.message}`);
    }
    throw error;
  }
  return [];
}

describe('validateDefinition', () => {
  it('accepts a serial chain and a parallel group', () => {
    const valid = definition([
      ...serial(step('contractor')),
      {
        group: {
          key: 'reviews',
          join: 'all',
          steps: [step('consultant'), step('hse')],
          outcomeRank: ['rejected', 'revise_and_resubmit', 'approved_with_comments', 'approved'],
        },
      },
    ]);
    expect(validateDefinition(valid).stages).toHaveLength(2);
  });

  it('reports a schema failure with its path', () => {
    const issues = issuesOf({ stages: [] });
    expect(issues.some((issue) => issue.startsWith('stages'))).toBe(true);
  });

  it('rejects a repeated key', () => {
    expect(issuesOf(definition(serial(step('a'), step('a'))))).toContain(
      'step a: the key "a" is used twice',
    );
  });

  it('rejects a permission missing from the catalogue', () => {
    const catalogue = { has: (permission: string) => permission !== 'submittal:review' };
    const issues = issuesOf(definition(serial(step('a'))), { catalogue });
    expect(issues.join()).toContain('"submittal:review" is not in the permission catalogue');
  });

  it('checks the permission of an outcome that names its own', () => {
    const own = step('a', {
      outcomes: ['approved', { outcome: 'rejected', permission: 'submittal:reject' }],
    });
    const catalogue = { has: (permission: string) => permission === 'submittal:review' };
    expect(issuesOf(definition(serial(own)), { catalogue }).join()).toContain('"submittal:reject"');
  });

  it('rejects nOfM larger than the group and an outcomeRank that misses an outcome', () => {
    const group = {
      group: {
        key: 'g',
        join: { nOfM: 3 },
        steps: [step('a'), step('b')],
        outcomeRank: ['rejected' as const],
      },
    };
    const issues = issuesOf(definition([group]));
    expect(issues.join()).toContain('nOfM is larger');
    expect(issues.join()).toContain('outcomeRank does not rank "approved"');
  });

  describe('conditions', () => {
    it('rejects a path outside the grammar', () => {
      const issues = issuesOf(
        definition(serial(step('a', { when: { eq: ['facts.Bad-Name', 1] } }))),
      );
      expect(issues.join()).toContain('camelCase');
    });

    it('rejects a steps path to a later or missing step', () => {
      const issues = issuesOf(
        definition(serial(step('a', { when: { eq: ['steps.b.outcome', 'approved'] } }), step('b'))),
      );
      expect(issues.join()).toContain('earlier stage');
    });

    it('accepts a steps path to an earlier step', () => {
      const ok = definition(
        serial(
          step('a'),
          step('b', { when: { eq: ['steps.a.outcome', 'approved_with_comments'] } }),
        ),
      );
      expect(issuesOf(ok)).toEqual([]);
    });

    it('keeps commercial facts out of facts.* and requires them to be declared', () => {
      const declared = definition(
        serial(step('a', { when: { gt: ['facts.amountMinor', 'threshold.limit'] } })),
        { commercialFacts: ['amountMinor'] },
      );
      expect(issuesOf(declared).join()).toContain('read through commercial.*');
      const undeclared = definition(
        serial(step('a', { when: { gt: ['commercial.amountMinor', 'threshold.limit'] } })),
      );
      expect(issuesOf(undeclared).join()).toContain('not declared in commercialFacts');
    });

    it('holds no amount: a commercial fact is compared only with a threshold path', () => {
      const literal = definition(
        serial(step('a', { when: { gt: ['commercial.amountMinor', 250_000] } })),
        { commercialFacts: ['amountMinor'] },
      );
      expect(issuesOf(literal).join()).toContain('only with a threshold path');
      const list = definition(
        serial(step('a', { when: { in: ['commercial.amountMinor', [1, 2]] } })),
        { commercialFacts: ['amountMinor'] },
      );
      expect(issuesOf(list).join()).toContain('literal list');
      const ok = definition(
        serial(step('a', { when: { gt: ['commercial.amountMinor', 'threshold.limit'] } })),
        { commercialFacts: ['amountMinor'] },
      );
      expect(issuesOf(ok)).toEqual([]);
    });

    it('does not mix steps and commercial paths in one condition', () => {
      const mixed = definition(
        serial(
          step('a'),
          step('b', {
            when: {
              and: [
                { eq: ['steps.a.outcome', 'approved'] },
                { gt: ['commercial.amountMinor', 'threshold.limit'] },
              ],
            },
          }),
        ),
        { commercialFacts: ['amountMinor'] },
      );
      expect(issuesOf(mixed).join()).toContain('cannot mix');
    });

    it('rejects a condition nested deeper than 6', () => {
      let nested: Record<string, unknown> = { eq: ['facts.a', 1] };
      for (let level = 0; level < 6; level += 1) nested = { not: nested };
      expect(issuesOf(definition(serial(step('a', { when: nested as never }))))).toContain(
        'stages.0.a.when: the condition is nested deeper than 6',
      );
    });
  });

  describe('maker-checker references', () => {
    it('accepts instance.submitter and an earlier step', () => {
      const ok = definition(
        serial(
          step('prepare'),
          step('approve', {
            constraints: { actorNot: ['instance.submitter', 'step:prepare.actor'] },
          }),
        ),
      );
      expect(issuesOf(ok)).toEqual([]);
    });

    it('rejects an unknown or later step reference', () => {
      const bad = definition(
        serial(step('approve', { constraints: { actorNot: ['step:later.actor'] } }), step('later')),
      );
      expect(issuesOf(bad).join()).toContain('step:later.actor');
    });
  });

  describe('deemed outcomes', () => {
    const deemedStep = step('a', {
      allowDeemed: true,
      sla: {
        due: { unit: 'working_days', amount: 5 },
        reminders: [],
        escalation: [],
        deemedAfter: { unit: 'working_days', amount: 5 },
      },
    });

    it('needs a basis, and forbids a financial template and a signature', () => {
      expect(issuesOf(definition(serial(deemedStep))).join()).toContain('deemedBasis');
      expect(
        issuesOf(
          definition(serial(deemedStep), { deemedBasis: 'template', financial: true }),
        ).join(),
      ).toContain('financial template never allows');
      expect(
        issuesOf(
          definition(serial({ ...deemedStep, signatureRequired: true }), {
            deemedBasis: 'template',
          }),
        ).join(),
      ).toContain('needs a signature');
    });

    it('needs deemedAfter', () => {
      const missing = definition(serial(step('a', { allowDeemed: true })), {
        deemedBasis: 'template',
      });
      expect(issuesOf(missing).join()).toContain('deemedAfter');
    });

    it('is accepted with a basis', () => {
      expect(issuesOf(definition(serial(deemedStep), { deemedBasis: 'contract' }))).toEqual([]);
    });
  });
});

describe('a step assigned to a party without a login', () => {
  const assigned = (partyType: string) =>
    definition(
      serial(step('review', { assigneeRule: { kind: 'role', role: 'reviewer', partyType } })),
    );

  it.each(['subcontractor', 'supplier', 'domestic_subcontractor', 'authority'])(
    'is refused for %s',
    (partyType) => {
      expect(issuesOf(assigned(partyType))).toEqual([
        expect.stringContaining(`"${partyType}" has no login`),
      ]);
    },
  );

  it.each(['contractor', 'consultant', 'testing_lab', 'verifier'])(
    'is accepted for %s',
    (partyType) => {
      expect(issuesOf(assigned(partyType))).toEqual([]);
    },
  );
});

describe('definitionHash', () => {
  it('is stable for equal content and changes with any edit', () => {
    const one = definition(serial(step('a')));
    const same = definition(serial(step('a')));
    const edited = definition(serial(step('a', { permission: 'submittal:approve' })));
    expect(definitionHash(one)).toBe(definitionHash(same));
    expect(definitionHash(one)).not.toBe(definitionHash(edited));
    expect(definitionHash(one)).toMatch(/^[0-9a-f]{64}$/);
  });
});
