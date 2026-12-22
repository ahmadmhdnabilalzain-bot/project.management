import { workflowStepOpenedV1 } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  createNotificationTypeRegistry,
  defineNotificationType,
  type NotificationTypeSpec,
  parseNotificationParams,
} from './notification-type.js';

const s0 = { sensitivity: 'S0' } as const;

const spec = (overrides: Partial<NotificationTypeSpec> = {}): NotificationTypeSpec => ({
  typeKey: 'workflow.step_assigned',
  class: 'assignment',
  urgency: 'normal',
  eventName: workflowStepOpenedV1.type,
  paramsSchema: z.strictObject({ stepKey: z.string().max(64).meta(s0) }),
  messages: {
    en: { title: 'A step is waiting for you: {stepKey}' },
    ar: { title: 'خطوة بانتظارك: {stepKey}' },
  },
  recipients: () => Promise.resolve([]),
  reason: 'assignee',
  content: () => ({ record: { type: 'submittal', id: '' }, params: {} }),
  ...overrides,
});

const params = (shape: z.ZodRawShape) => z.strictObject(shape);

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

  it.each([
    ['a field marked S1', params({ who: z.uuid().meta({ sensitivity: 'S1' }) })],
    ['a field with no sensitivity', params({ stepKey: z.string().max(8) })],
    ['a money field', params({ claimAmount: z.number().int().meta(s0) })],
    ['unbounded text', params({ note: z.string().meta(s0) })],
    ['a schema that accepts unknown fields', z.object({ stepKey: z.string().max(8).meta(s0) })],
    ['a nested object', params({ box: z.strictObject({ a: z.uuid().meta(s0) }).meta(s0) })],
  ])('refuses %s in params', (_case, paramsSchema) => {
    expect(() => defineNotificationType(spec({ paramsSchema }))).toThrow(/params/i);
  });

  it.each(['en', 'ar'] as const)('refuses a type with no %s message', (locale) => {
    const messages = { ...spec().messages, [locale]: { title: '  ' } };
    expect(() => defineNotificationType(spec({ messages }))).toThrow(new RegExp(locale));
  });

  it('refuses a message that names a value params does not declare', () => {
    const messages = { ...spec().messages, ar: { title: 'المبلغ {amount}' } };
    expect(() => defineNotificationType(spec({ messages }))).toThrow(/amount/);
  });
});

describe('parseNotificationParams', () => {
  const type = defineNotificationType(
    spec({
      paramsSchema: params({ codes: z.array(z.string().max(64)).max(100).meta(s0) }),
      messages: { en: { title: 'Codes' }, ar: { title: 'رموز' } },
    }),
  );

  it('returns the validated params', () => {
    expect(parseNotificationParams(type, { codes: ['a'] })).toEqual({ codes: ['a'] });
  });

  it('refuses params that break the schema', () => {
    expect(() => parseNotificationParams(type, { codes: 'a' })).toThrow(/workflow.step_assigned/);
  });

  it('refuses params over 1 KB of UTF-8', () => {
    const codes = Array.from({ length: 20 }, () => 'ع'.repeat(30));
    expect(() => parseNotificationParams(type, { codes })).toThrow(/1024/);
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
