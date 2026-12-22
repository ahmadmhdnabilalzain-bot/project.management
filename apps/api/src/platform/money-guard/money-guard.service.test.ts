import { MONEY_GUARD_MAX_LENGTH, PROBLEM_CODES, problemDetailsSchema } from '@pm/contracts';
import type { PinoLogger } from 'nestjs-pino';
import { describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../test/support/create-stub.js';
import { RequestValidationError } from '../errors/request-validation.error.js';
import { mapExceptionToProblem } from '../http/map-exception.js';
import { MoneyGuard } from './money-guard.service.js';
import { MoneyInTextError } from './money-in-text.error.js';

function setup() {
  const warn = vi.fn();
  const guard = new MoneyGuard(createStub<Pick<PinoLogger, 'warn'>>({ warn }));
  return { guard, warn };
}

const failure = (run: () => void): MoneyInTextError => {
  try {
    run();
  } catch (error) {
    if (error instanceof MoneyInTextError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected the guard to refuse');
};

describe('MoneyGuard.check', () => {
  it.each([undefined, null, '', 'Level 10 slab', 'Abu Dhabi 2030', 'جميع المبالغ بالدرهم'])(
    'lets %j through without logging',
    (text) => {
      const { guard, warn } = setup();
      expect(() => {
        guard.check('title', text);
      }).not.toThrow();
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it('refuses an amount with 422 MONEY_IN_TEXT naming only the field', () => {
    const { guard } = setup();
    const error = failure(() => {
      guard.check('description', 'Allow AED 450/m2');
    });

    expect(error.code).toBe(PROBLEM_CODES.moneyInText);
    expect(error.status).toBe(422);
    expect(error.clientParams).toEqual({ field: 'description' });
    expect(error.ruleId).toBe('MG-001');
    expect(JSON.stringify(error.clientParams)).not.toContain('450');
  });

  it('logs the field and the rule row but never the text', () => {
    const { guard, warn } = setup();
    failure(() => {
      guard.check('note', 'secret price 5000 dirhams');
    });

    expect(warn).toHaveBeenCalledTimes(1);
    const [fields] = warn.mock.calls[0] as [Record<string, unknown>, string];
    expect(fields).toEqual({ field: 'note', ruleId: 'MG-015' });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('5000');
  });

  it('maps to a problem with params.field, status 422 and no text', () => {
    const { guard } = setup();
    const error = failure(() => {
      guard.check('title', '$1,200 allowance');
    });

    const { problem, logLevel } = mapExceptionToProblem(error, {
      requestId: 'req-1',
      instance: '/v1/projects/p/blockers',
    });

    expect(problem).toMatchObject({
      status: 422,
      code: 'MONEY_IN_TEXT',
      type: 'urn:problem:money-in-text',
      title: 'Money In Text',
      params: { field: 'title' },
    });
    expect(problemDetailsSchema.safeParse(problem).success).toBe(true);
    expect(JSON.stringify(problem)).not.toContain('1,200');
    expect(logLevel).toBe('warn');
  });
});

describe('MoneyGuard.check on a very long text', () => {
  it('refuses it as too long, never lets it through', () => {
    const { guard } = setup();
    expect(() => {
      guard.check('note', 'a'.repeat(MONEY_GUARD_MAX_LENGTH + 1));
    }).toThrow(RequestValidationError);
  });
});

describe('MoneyGuard.checkAll', () => {
  it('refuses on the first guarded field that carries an amount, in the order given', () => {
    const { guard } = setup();
    const error = failure(() => {
      guard.checkAll({ title: 'fine', description: 'AED 5', note: '$9' });
    });
    expect(error.clientParams).toEqual({ field: 'description' });
  });

  it('passes when every field is clean or empty', () => {
    const { guard } = setup();
    expect(() => {
      guard.checkAll({ title: 'Level 10', description: null, note: undefined });
    }).not.toThrow();
  });
});

describe('MoneyGuard.scan', () => {
  it('returns the typed result without throwing or logging', () => {
    const { guard, warn } = setup();
    expect(guard.scan('Level 10')).toEqual({ clean: true });
    const hit = guard.scan('AED 5');
    expect(hit.clean).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });
});
