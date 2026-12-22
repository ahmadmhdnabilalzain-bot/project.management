import { z } from 'zod';
import { workflowStepOpenedV1 } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  createNotificationTypeRegistry,
  defineNotificationType,
  type NotificationTypeSpec,
  parseNotificationParams,
} from './notification-type.js';

const spec = (overrides: Partial<NotificationTypeSpec> = {}): NotificationTypeSpec => ({
  typeKey: 'workflow.step_assigned',
  class: 'assignment',
  urgency: 'normal',
  eventName: workflowStepOpenedV1.type,
  params: { stepKey: z.enum(['review', 'approve']) },
  messages: {
    en: { title: 'A step is waiting for you: {stepKey}' },
    ar: { title: 'خطوة بانتظارك: {stepKey}' },
  },
  recipients: () => Promise.resolve([]),
  reason: 'assignee',
  content: () => ({ record: { type: 'submittal', id: '' }, params: {} }),
  ...overrides,
});

/** A title that names no param, so only the params checks can refuse the declaration. */
const plain = { en: { title: 'x' }, ar: { title: 'x' } };

describe('defineNotificationType', () => {
  it('accepts a valid type and freezes it', () => {
    const type = defineNotificationType(spec());
    expect(type.typeKey).toBe('workflow.step_assigned');
    expect(Object.isFrozen(type)).toBe(true);
  });

  it.each(['StepAssigned', 'workflow', 'workflow.Step', 'workflow..x', 'workflow.step assigned'])(
    'refuses the type key "%s"',
    (typeKey) => {
      expect(() => defineNotificationType(spec({ typeKey }))).toThrow(/type key/i);
    },
  );

  it('refuses an unknown class', () => {
    expect(() => defineNotificationType(spec({ class: 'marketing' as never }))).toThrow(/class/i);
  });

  it('refuses an event with no registered contract', () => {
    expect(() => defineNotificationType(spec({ eventName: 'workflow.nothing.v1' }))).toThrow(
      /contract/i,
    );
  });

  it('refuses a commercial type until the contract-party tables exist', () => {
    expect(() => defineNotificationType(spec({ commercial: true }))).toThrow(/commercial/i);
  });

  it.each(['text', 'string', 'money', 'amount', 'toString', undefined])(
    'refuses the param kind "%s": the list is closed',
    (kind) => {
      const params = { title: kind as never };
      expect(() => defineNotificationType(spec({ params, messages: plain }))).toThrow(/bad params/);
    },
  );

  it.each(['en', 'ar'] as const)('refuses a type with no %s message', (locale) => {
    const messages = { ...spec().messages, [locale]: { title: '  ' } };
    expect(() => defineNotificationType(spec({ messages }))).toThrow(new RegExp(locale));
  });

  it('refuses an open catalogue key, and a set holding prose or an amount', () => {
    for (const param of ['catalogue_key', z.enum(['review', 'AED 1,500,000'])]) {
      const params = { title: param as never };
      expect(() => defineNotificationType(spec({ params, messages: plain }))).toThrow(/bad params/);
    }
  });

  it('refuses a value outside the closed set of its param', () => {
    const type = defineNotificationType(spec());
    expect(() => parseNotificationParams(type, { stepKey: 'aed1500000' })).toThrow(/schema/);
  });

  it('refuses a message that names a value params does not declare', () => {
    const messages = { ...spec().messages, ar: { title: 'المبلغ {amount}' } };
    expect(() => defineNotificationType(spec({ messages }))).toThrow(/amount/);
  });
});

describe('parseNotificationParams', () => {
  const type = defineNotificationType(
    spec({
      params: {
        record: 'record_ref',
        key: z.enum(['review', 'consultantReview']),
        on: 'date',
        count: 'small_count',
      },
      messages: plain,
    }),
  );
  const valid = {
    record: '11111111-1111-4111-8111-111111111111',
    key: 'consultantReview',
    on: '2026-12-22',
    count: 3,
  };

  it('returns the validated params', () => {
    expect(parseNotificationParams(type, valid)).toEqual(valid);
  });

  it.each([
    ['a name as a record reference', { record: 'Ahmed Ali' }],
    ['free text as a key', { key: 'Villa 12 variation claim' }],
    ['a key over 40 characters', { key: 'a'.repeat(41) }],
    ['a number as a key', { key: '1500000' }],
    ['a date with a time', { on: '2026-12-22T10:00:00Z' }],
    ['an amount as a count', { count: 1_500_000 }],
    ['a fraction as a count', { count: 2.5 }],
    ['a negative count', { count: -1 }],
    ['an extra field', { title: 'x' }],
  ])('refuses %s', (_case, override) => {
    expect(() => parseNotificationParams(type, { ...valid, ...override })).toThrow(
      /workflow.step_assigned/,
    );
  });

  it('refuses params over 1 KB of UTF-8', () => {
    const names = Array.from({ length: 30 }, (_, index) => `record${String(index)}`);
    const big = defineNotificationType(
      spec({
        params: Object.fromEntries(names.map((name) => [name, 'record_ref' as const])),
        messages: plain,
      }),
    );
    const input = Object.fromEntries(names.map((name) => [name, valid.record]));
    expect(() => parseNotificationParams(big, input)).toThrow(/1024/);
  });
});

describe('createNotificationTypeRegistry', () => {
  it('finds types by key and by the event they react to', () => {
    const first = defineNotificationType(spec());
    const second = defineNotificationType(spec({ typeKey: 'workflow.step_fyi' }));
    const registry = createNotificationTypeRegistry([first, second]);
    expect(registry.find('workflow.step_fyi')).toBe(second);
    expect(registry.forEvent(workflowStepOpenedV1.type)).toEqual([first, second]);
    expect(registry.forEvent('workflow.closed.v1')).toEqual([]);
    expect(registry.eventTypes).toEqual([workflowStepOpenedV1.type]);
  });

  it('refuses the same key twice', () => {
    const type = defineNotificationType(spec());
    expect(() => createNotificationTypeRegistry([type, type])).toThrow(/twice/);
  });
});
