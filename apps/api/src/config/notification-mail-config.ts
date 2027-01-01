/**
 * Notifications by mail as well (ADR-0015 D6, D7). Off unless the address of the application is
 * set here; then the mail server, the identity issuer and a client that may look users up are all
 * needed. Only the worker reads this.
 */
import { z } from 'zod';
import { MIN_REDACTABLE_LENGTH } from '../platform/redaction/registered-values.js';
import type { MailProblem } from './mail-config.js';

const blankUnset = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema);

const url = () => blankUnset(z.url({ protocol: /^https?$/ }).optional());
const text = () => blankUnset(z.string().trim().min(1).optional());

export const notificationMailEnvShape = {
  /** The origin of the web application. Setting it turns notification mail on. */
  NOTIFICATION_MAIL_APP_URL: url(),
  /** The issuer exactly as tokens name it; its last path segment after `realms/` is the realm. */
  NOTIFICATION_MAIL_ISSUER: url(),
  /** The identity server as the worker reaches it. */
  NOTIFICATION_MAIL_DIRECTORY_URL: url(),
  NOTIFICATION_MAIL_CLIENT_ID: text(),
  NOTIFICATION_MAIL_CLIENT_SECRET: text(),
};

export interface NotificationMailConfig {
  readonly appUrl: string;
  readonly issuer: string;
  readonly directory: {
    readonly url: string;
    readonly realm: string;
    readonly clientId: string;
    readonly clientSecret: string;
  };
}

type Env = z.output<z.ZodObject<typeof notificationMailEnvShape>>;

const REALM = /\/realms\/([^/]+)\/?$/;
const withoutSlash = (value: string): string => value.replace(/\/+$/, '');

/** `null`: off. A problem: asked for and incomplete, so off and said in the log. */
export function toNotificationMail(
  env: Env,
  hasMailServer: boolean,
): { readonly config: NotificationMailConfig | null; readonly problem: MailProblem | null } {
  const off = (variable: string, problem: string) => ({
    config: null,
    problem: { variable, problem },
  });
  const appUrl = env.NOTIFICATION_MAIL_APP_URL;
  if (appUrl === undefined) return { config: null, problem: null };
  if (!hasMailServer) return off('MAIL_SMTP_HOST', 'is needed for notification mail');
  const issuer = env.NOTIFICATION_MAIL_ISSUER;
  const realm = issuer === undefined ? undefined : REALM.exec(issuer)?.[1];
  if (issuer === undefined || realm === undefined) {
    return off('NOTIFICATION_MAIL_ISSUER', 'must be the issuer, ending in /realms/<name>');
  }
  const directoryUrl = env.NOTIFICATION_MAIL_DIRECTORY_URL;
  if (directoryUrl === undefined) return off('NOTIFICATION_MAIL_DIRECTORY_URL', 'is needed');
  const clientId = env.NOTIFICATION_MAIL_CLIENT_ID;
  if (clientId === undefined) return off('NOTIFICATION_MAIL_CLIENT_ID', 'is needed');
  const clientSecret = env.NOTIFICATION_MAIL_CLIENT_SECRET;
  if (clientSecret === undefined) return off('NOTIFICATION_MAIL_CLIENT_SECRET', 'is needed');
  // Shorter than this, it could not be removed from a log line (RULINGS §15).
  if (clientSecret.length < MIN_REDACTABLE_LENGTH) {
    return off('NOTIFICATION_MAIL_CLIENT_SECRET', 'is too short to be a secret');
  }
  return {
    problem: null,
    config: {
      appUrl,
      issuer,
      directory: { url: withoutSlash(directoryUrl), realm, clientId, clientSecret },
    },
  };
}
