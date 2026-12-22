import { EVENT_CONTRACTS } from '@pm/contracts';
import { z } from 'zod';
import type { ConsumedEvent } from '../../../../platform/events/consumers/handler.js';
import type { NotificationContent, RecipientResolver } from '../ports.js';
import {
  NOTIFICATION_CLASSES,
  NOTIFICATION_LOCALES,
  NOTIFICATION_URGENCIES,
  type NotificationClass,
  type NotificationLocale,
  type NotificationUrgency,
} from './notification-class.js';
import {
  CATALOGUE_KEY_PATTERN,
  NOTIFICATION_PARAM_KINDS,
  type NotificationParam,
  type NotificationParams,
} from './notification-params.js';

/** `<spec>.<event>`, lower snake case. It is stored on every row, so it never changes. */
export const NOTIFICATION_TYPE_KEY_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
export const MAX_PARAMS_BYTES = 1024;

const PLACEHOLDER = /\{([^{}]*)\}/g;

export interface NotificationTypeSpec {
  readonly typeKey: string;
  readonly class: NotificationClass;
  readonly urgency: NotificationUrgency;
  /** The versioned event type the planner reacts to. */
  readonly eventName: string;
  /** What a row stores beside the record reference. */
  readonly params: NotificationParams;
  /** The title in every language, with `{param}` placeholders only. */
  readonly messages: Readonly<Record<NotificationLocale, { readonly title: string }>>;
  readonly recipients: RecipientResolver;
  /** Why they are told, stored on the row, for example `assignee`. */
  readonly reason: string;
  readonly content: (event: ConsumedEvent) => NotificationContent;
  /** A type that carries money. Refused until `notification_con` exists (R7, R9). */
  readonly commercial?: boolean;
}

export type NotificationType = Readonly<Omit<NotificationTypeSpec, 'commercial'>> & {
  /** Built from `params`. */
  readonly paramsSchema: z.ZodObject;
};

function paramProblem(param: NotificationParam): string | undefined {
  if (param instanceof z.ZodEnum) {
    const open = param.options.filter(
      (key) => typeof key !== 'string' || !CATALOGUE_KEY_PATTERN.test(key),
    );
    return open.length === 0 ? undefined : `"${open.join('", "')}" is not a catalogue key`;
  }
  return Object.hasOwn(NOTIFICATION_PARAM_KINDS, param) ? undefined : `unknown kind "${param}"`;
}

function paramsProblems(spec: NotificationTypeSpec): string[] {
  return Object.entries(spec.params).flatMap(([name, param]) => {
    const problem = paramProblem(param);
    return problem === undefined ? [] : [`${name}: ${problem}`];
  });
}

function paramsSchemaOf(params: NotificationParams): z.ZodObject {
  const fields = Object.entries(params).map(
    ([name, param]) =>
      [name, param instanceof z.ZodEnum ? param : NOTIFICATION_PARAM_KINDS[param]] as const,
  );
  return z.strictObject(Object.fromEntries(fields));
}

function messageProblems(spec: NotificationTypeSpec): string[] {
  const declared = new Set(Object.keys(spec.params));
  return NOTIFICATION_LOCALES.flatMap((locale) => {
    const title = spec.messages[locale].title.trim();
    if (title === '') {
      return [`no ${locale} title`];
    }
    return [...title.matchAll(PLACEHOLDER)]
      .map((match) => match[1] ?? '')
      .filter((name) => !declared.has(name))
      .map((name) => `${locale} title names {${name}}, which params does not declare`);
  });
}

/**
 * Declares a notification type (ADR-0015 D1). A bad declaration is a programming error, so it
 * throws at start-up: a bad key, an unknown class, event or urgency, a commercial type, a param
 * of an unknown kind, or a missing or unfillable title.
 */
export function defineNotificationType(spec: NotificationTypeSpec): NotificationType {
  const refuse = (reason: string): never => {
    throw new Error(`Notification type "${spec.typeKey}": ${reason}.`);
  };
  if (!NOTIFICATION_TYPE_KEY_PATTERN.test(spec.typeKey)) {
    refuse('the type key must look like "spec.event"');
  }
  if (!Object.hasOwn(NOTIFICATION_CLASSES, spec.class)) {
    refuse(`unknown class "${spec.class}"`);
  }
  if (!NOTIFICATION_URGENCIES.includes(spec.urgency)) {
    refuse(`unknown urgency "${spec.urgency}"`);
  }
  if (!EVENT_CONTRACTS.some((contract) => contract.type === spec.eventName)) {
    refuse(`"${spec.eventName}" has no registered contract`);
  }
  if (spec.commercial === true) {
    refuse('commercial types are not supported until notification_con exists');
  }
  const params = paramsProblems(spec);
  if (params.length > 0) {
    refuse(`bad params (${params.join('; ')})`);
  }
  const messages = messageProblems(spec);
  if (messages.length > 0) {
    refuse(messages.join('; '));
  }
  const { commercial: _commercial, ...type } = spec;
  return Object.freeze({ ...type, paramsSchema: paramsSchemaOf(spec.params) });
}

/** The params of one notification, validated at plan time before they are stored. */
export function parseNotificationParams(
  type: NotificationType,
  input: unknown,
): Record<string, unknown> {
  const parsed = type.paramsSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(`Notification type "${type.typeKey}": params break the schema.`, {
      cause: parsed.error,
    });
  }
  if (Buffer.byteLength(JSON.stringify(parsed.data), 'utf8') > MAX_PARAMS_BYTES) {
    throw new Error(
      `Notification type "${type.typeKey}": params exceed ${String(MAX_PARAMS_BYTES)} bytes.`,
    );
  }
  return parsed.data;
}

export interface NotificationTypeRegistry {
  readonly types: readonly NotificationType[];
  /** The event types the planner subscribes to. */
  readonly eventTypes: readonly string[];
  find(typeKey: string): NotificationType | undefined;
  forEvent(eventName: string): readonly NotificationType[];
}

/** Every notification type of the process, checked for unique keys. */
export function createNotificationTypeRegistry(
  types: readonly NotificationType[],
): NotificationTypeRegistry {
  const byKey = new Map<string, NotificationType>();
  types.forEach((type) => {
    if (byKey.has(type.typeKey)) {
      throw new Error(`Notification type "${type.typeKey}" is declared twice.`);
    }
    byKey.set(type.typeKey, type);
  });
  return {
    types,
    eventTypes: [...new Set(types.map((type) => type.eventName))],
    find: (typeKey) => byKey.get(typeKey),
    forEvent: (eventName) => types.filter((type) => type.eventName === eventName),
  };
}
