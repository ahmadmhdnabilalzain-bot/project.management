/**
 * The one way out for email (ADR-0015). Who may import it is checked by
 * `email-transport.architecture.test.ts`: an address leaves the platform only through a named act.
 */
export interface EmailAttachment {
  readonly filename: string;
  readonly contentType: string;
  readonly content: Uint8Array;
}

export interface EmailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  /** The same for every attempt of one message, so that a repeat can be folded. */
  readonly messageId: string;
  readonly attachments: readonly EmailAttachment[];
}

export type EmailOutcome =
  /** The mail server took the message. Nobody can say that it was received. */
  | 'accepted'
  /** The server will never take it for this address. */
  | 'address_refused'
  /** The server will never take this message. */
  | 'refused'
  /** Certainly not taken: it could not be reached, or asked to be tried again. */
  | 'unavailable'
  /** The connection was lost or cut while the message was on its way: it may have arrived. */
  | 'unknown';

export interface EmailTransport {
  send(message: EmailMessage, signal: AbortSignal): Promise<EmailOutcome>;
}
