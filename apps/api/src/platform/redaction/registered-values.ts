/**
 * The real sensitive values of this process, taken from its own configuration at start and removed
 * from the log wherever they appear (RULINGS §15). The patterns in `sensitive-data.ts` are the
 * second layer: they know shapes, this list knows the values.
 */
import { DEV_DEFAULT_SECRETS } from './development-defaults.js';

/** Shorter text also occurs by chance. Outside `local`, such a password is refused at start. */
export const MIN_REDACTABLE_LENGTH = 6;

/** Connection URLs: only the password is sensitive, the host must stay readable. */
const URL_VARIABLES = [
  'DATABASE_URL',
  'DATABASE_MIGRATION_URL',
  'EVENTS_RELAY_DATABASE_URL',
  'ATTACHMENT_SWEEPER_DATABASE_URL',
  'WORKFLOW_TIMER_DATABASE_URL',
  'AUDIT_VERIFY_DATABASE_URL',
  'VALKEY_URL',
  'SESSION_VALKEY_URL',
] as const;

const VALUE_VARIABLES = [
  'S3_SECRET_ACCESS_KEY',
  'S3_UPLOAD_SECRET_ACCESS_KEY',
  'S3_DOCUMENT_SECRET_ACCESS_KEY',
  'AUDIT_ANCHOR_S3_SECRET_ACCESS_KEY',
  'OIDC_CLIENT_SECRET',
  'SESSION_LOCAL_KEK',
  'AUTH_IP_PEPPER',
  'SMTP_PASSWORD',
  'MAIL_SMTP_PASSWORD',
  'NOTIFICATION_MAIL_CLIENT_SECRET',
  'MAIL_ADDRESS_SEALING_KEY',
  'MAIL_ADDRESS_EARLIER_KEYS',
  'RENDERER_PASSWORD',
  'EVENTS_SIGNING_PRIVATE_KEY',
  'CRYPTO_DEV_ROOT_KEY',
  'ATTENDANCE_DEVICE_SECRET_SEALING_KEY',
] as const;

/** Longest first, so a value that contains another is removed whole. */
let registered: readonly string[] = [];

const percentDecoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

const lowerCaseEscapes = (text: string): string =>
  text.replaceAll(/%[0-9A-F]{2}/g, (escape) => escape.toLowerCase());

const jsonEscaped = (text: string): string => JSON.stringify(text).slice(1, -1);

/** A value as it can be written: raw, percent-encoded (also twice), form-encoded, and in JSON. */
function writtenForms(value: string): string[] {
  const component = encodeURIComponent(value);
  const encoded = [
    component,
    encodeURIComponent(component),
    encodeURI(value),
    new URLSearchParams({ v: value }).toString().slice(2),
  ];
  const plain = [value, ...encoded, ...encoded.map(lowerCaseEscapes)];
  // And as the finished line writes it, also when the text was JSON already.
  const inJson = plain.map(jsonEscaped);
  return [...plain, ...inJson, ...inJson.map(jsonEscaped)];
}

export function registerSensitiveValues(values: readonly string[]): void {
  const forms = values
    .filter((value) => value.length >= MIN_REDACTABLE_LENGTH && !DEV_DEFAULT_SECRETS.has(value))
    .flatMap(writtenForms);
  registered = [...new Set([...registered, ...forms])].sort((a, b) => b.length - a.length);
}

/** The password of a URL, as the URL writes it and decoded. */
function urlPasswords(value: string): string[] {
  if (!URL.canParse(value)) {
    return [value];
  }
  const url = new URL(value);
  return [url.password, url.searchParams.get('password') ?? ''].flatMap((password) => [
    password,
    percentDecoded(password),
  ]);
}

/** `name=value,name=value`: each value, and the token after a scheme word such as `Bearer`. */
const headerValues = (value: string): string[] =>
  value.split(',').flatMap((pair) => {
    const text = pair.slice(pair.indexOf('=') + 1).trim();
    return [text, ...text.split(' ').slice(1)];
  });

/** Call before the configuration is checked, so that a refused start is covered too. */
export function registerSensitiveEnvironment(
  environment: Readonly<Record<string, string | undefined>>,
): void {
  const read = (variable: string): string => environment[variable]?.trim() ?? '';
  registerSensitiveValues([
    ...URL_VARIABLES.flatMap((variable) => urlPasswords(read(variable))),
    ...VALUE_VARIABLES.map(read),
    ...read('CRYPTO_DEV_RETIRED_ROOT_KEYS')
      .split(',')
      .map((key) => key.trim()),
    ...headerValues(read('OTEL_EXPORTER_OTLP_HEADERS')),
  ]);
}

export function removeRegisteredValues(text: string, replacement: string): string {
  return registered.reduce((result, form) => result.replaceAll(form, replacement), text);
}
