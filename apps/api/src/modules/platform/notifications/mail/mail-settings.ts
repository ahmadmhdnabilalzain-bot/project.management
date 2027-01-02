import type { EmailTransport } from '../../../../platform/email/email-transport.js';
import type { MailDirectory } from './mail-directory.js';

/** What the worker mails notifications with. */
export interface NotificationMailSettings {
  readonly transport: EmailTransport;
  readonly directory: MailDirectory;
  /** The origin of the web application: every link is built from it, never from a request. */
  readonly appUrl: string;
  /** The issuer whose subjects the directory knows. */
  readonly issuer: string;
}

/**
 * Bound by the worker once it has its configuration. Unbound, which is the default, no mail is
 * planned and none is sent.
 */
export interface DeferredNotificationMail {
  bind(settings: NotificationMailSettings): void;
  current(): NotificationMailSettings | null;
}

export function deferredNotificationMail(): DeferredNotificationMail {
  let bound: NotificationMailSettings | null = null;
  return {
    bind: (settings) => {
      bound = settings;
    },
    current: () => bound,
  };
}
