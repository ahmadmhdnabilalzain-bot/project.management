/**
 * Email that a person sends from the platform (docs/design/send-to-subcontractor.md). The API seals
 * the recipient's address and needs only the sealing key; the worker opens it and talks to the mail
 * server. Off by default: without a server, a send fails and says so.
 */
import { z } from 'zod';

const KEY_BYTES = 32;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const blankUnset = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema);

const EARLIER = /^([A-Za-z0-9._-]{1,32}):([A-Za-z0-9+/]+={0,2})$/;

export const contactSealingEnvShape = {
  /** 32 random bytes, base64: seals the addresses of contacts. Unset: no contact can be added. */
  MAIL_ADDRESS_SEALING_KEY: blankUnset(
    z
      .string()
      .regex(BASE64, 'must be base64')
      .refine((value) => Buffer.from(value, 'base64').length === KEY_BYTES, {
        error: `must decode to ${String(KEY_BYTES)} bytes`,
      })
      .optional(),
  ),
  MAIL_ADDRESS_SEALING_KEY_ID: blankUnset(
    z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,32}$/)
      .default('v1'),
  ),
  MAIL_ADDRESS_EARLIER_KEYS: blankUnset(
    z
      .string()
      .transform((value, context) => {
        const keys = value.split(',').map((entry) => {
          const [, id = '', material = ''] = EARLIER.exec(entry.trim()) ?? [];
          return { id, material };
        });
        if (keys.some(({ material }) => Buffer.from(material, 'base64').length !== KEY_BYTES)) {
          context.addIssue({ code: 'custom', message: 'must be id:base64 of 32 bytes, by commas' });
          return z.NEVER;
        }
        return keys;
      })
      .optional(),
  ),
};

export const mailServerEnvShape = {
  /** Unset: sending is off. */
  MAIL_SMTP_HOST: blankUnset(z.string().trim().min(1).optional()),
  MAIL_SMTP_PORT: blankUnset(z.coerce.number().int().min(1).max(65535).default(587)),
  /** `true`: TLS from the first byte. Otherwise the connection has to be upgraded before use. */
  MAIL_SMTP_SECURE: blankUnset(z.enum(['true', 'false']).default('false')),
  MAIL_SMTP_USERNAME: blankUnset(z.string().min(1).optional()),
  MAIL_SMTP_PASSWORD: blankUnset(z.string().min(1).optional()),
  MAIL_FROM: blankUnset(z.email().optional()),
};

export interface ContactSealingConfig {
  readonly id: string;
  /** Base64 of 32 bytes. */
  readonly material: string;
  /** Read only. */
  readonly earlier: readonly { readonly id: string; readonly material: string }[];
}

export interface MailServerConfig {
  readonly host: string;
  readonly port: number;
  readonly secure: boolean;
  readonly auth: { readonly user: string; readonly pass: string } | null;
  readonly from: string;
}

export function toContactSealing(
  env: z.output<z.ZodObject<typeof contactSealingEnvShape>>,
): ContactSealingConfig | null {
  return env.MAIL_ADDRESS_SEALING_KEY === undefined
    ? null
    : {
        id: env.MAIL_ADDRESS_SEALING_KEY_ID,
        material: env.MAIL_ADDRESS_SEALING_KEY,
        earlier: env.MAIL_ADDRESS_EARLIER_KEYS ?? [],
      };
}

export interface MailProblem {
  readonly variable: string;
  readonly problem: string;
}

/**
 * A half-set mail server. It stops no process: the worker is not ready and names the variable, and
 * a send says that sending is not set up.
 */
export function mailServerProblem(
  env: z.output<z.ZodObject<typeof mailServerEnvShape & typeof contactSealingEnvShape>>,
): MailProblem | null {
  const set = [env.MAIL_FROM, env.MAIL_SMTP_USERNAME, env.MAIL_SMTP_PASSWORD];
  if (env.MAIL_SMTP_HOST === undefined) {
    return set.every((value) => value === undefined)
      ? null
      : { variable: 'MAIL_SMTP_HOST', problem: 'is needed with the other mail settings' };
  }
  if (env.MAIL_FROM === undefined) {
    return { variable: 'MAIL_FROM', problem: 'is needed with MAIL_SMTP_HOST' };
  }
  if ((env.MAIL_SMTP_USERNAME === undefined) !== (env.MAIL_SMTP_PASSWORD === undefined)) {
    return { variable: 'MAIL_SMTP_PASSWORD', problem: 'and MAIL_SMTP_USERNAME go together' };
  }
  if (env.MAIL_ADDRESS_SEALING_KEY === undefined) {
    return { variable: 'MAIL_ADDRESS_SEALING_KEY', problem: 'is needed with MAIL_SMTP_HOST' };
  }
  return null;
}

export function toMailServer(
  env: z.output<z.ZodObject<typeof mailServerEnvShape>>,
): MailServerConfig | null {
  if (env.MAIL_SMTP_HOST === undefined || env.MAIL_FROM === undefined) return null;
  return {
    host: env.MAIL_SMTP_HOST,
    port: env.MAIL_SMTP_PORT,
    secure: env.MAIL_SMTP_SECURE === 'true',
    auth:
      env.MAIL_SMTP_USERNAME === undefined || env.MAIL_SMTP_PASSWORD === undefined
        ? null
        : { user: env.MAIL_SMTP_USERNAME, pass: env.MAIL_SMTP_PASSWORD },
    from: env.MAIL_FROM,
  };
}
