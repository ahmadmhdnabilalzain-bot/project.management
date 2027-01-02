/**
 * Where a person's address comes from when a mail is about to leave. The product keeps no copy of
 * it (the invitation keeps a keyed hash only): the identity provider that verified it holds it.
 */
export interface MailDirectory {
  /** The verified address of this subject, or `null` when there is none to write to. */
  addressOf(subject: string, signal: AbortSignal): Promise<string | null>;
}
