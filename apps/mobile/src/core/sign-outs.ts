import { z } from 'zod';
import { type Clock, DAY_MS, type Fetch, readJson, type Store } from './ports';
import { serial } from './serial';

/** One keystore entry each: a keystore cannot list its keys, and its values are small. */
const SLOTS = 5;
const slotKey = (slot: number) => `ending.${String(slot)}`;
/** The longest an offline sign-in lives (ADR-0021): after it there is nothing left to end. */
const LIFETIME_MS = 30 * DAY_MS;
/** A server that does not answer must not hold up the one waiting for the next. */
const ANSWER_MS = 10_000;

const pendingSchema = z.object({
  issuer: z.string(),
  clientId: z.string(),
  token: z.string(),
  since: z.number(),
});
type Pending = z.infer<typeof pendingSchema>;

/**
 * Sign-ins the person has left, until the sign-in server confirms they are over. Deleting a token
 * from the phone does not end it: somebody who copied it could still use it. Without a signal it is
 * kept in the keystore and sent at the next one, only ever to the issuer that gave it.
 */
export class SignOuts {
  /** Changes to the slots take turns. Nothing waits for the network inside one. */
  private readonly turn = serial();
  /** Passes over the network run one after another, with at most one more waiting. */
  private readonly sending = serial();
  private next: Promise<number> | null = null;
  /** Sign-outs the keystore would not write: sent and counted while the app lives. */
  private unwritten: Pending[] = [];

  constructor(
    private readonly deps: {
      readonly secrets: Store;
      readonly fetch: Fetch;
      readonly now: Clock;
      readonly report: (message: string, error: unknown) => void;
      /** One more waits: one can be noted after the last count was read. */
      readonly added?: () => void;
    },
  ) {}

  /** Notes a sign-in to end. Written before anything else is removed, so a crash loses nothing. */
  async add(target: Omit<Pending, 'since'>): Promise<void> {
    const pending = { ...target, since: this.deps.now() };
    try {
      await this.turn(async () => {
        const kept = await this.slots();
        const free = kept.indexOf(null);
        const oldest = kept.reduce(
          (found, one, slot) => ((one?.since ?? 0) < (kept[found]?.since ?? 0) ? slot : found),
          0,
        );
        await this.deps.secrets.write(
          slotKey(free === -1 ? oldest : free),
          JSON.stringify(pending),
        );
      });
    } catch (error) {
      this.deps.report('The sign-out could not be stored', error);
      this.unwritten.push(pending);
    }
    this.deps.added?.();
  }

  /** How many the sign-in server has not confirmed. */
  async waiting(): Promise<number> {
    return (await this.slots()).filter((one) => one !== null).length + this.unwritten.length;
  }

  /**
   * Sends what waits, and answers how many still do. The pass that answers starts after the call,
   * so it includes a sign-out noted while an earlier pass was still waiting for its answer.
   */
  flush(): Promise<number> {
    this.next ??= this.sending(() => {
      this.next = null;
      return this.sendAll();
    });
    return this.next;
  }

  private async sendAll(): Promise<number> {
    for (const pending of [...this.unwritten]) {
      if (await this.isOver(pending)) {
        this.unwritten = this.unwritten.filter((one) => one !== pending);
      }
    }
    const kept = await this.turn(() => this.slots());
    for (const [slot, pending] of kept.entries()) {
      if (pending !== null && (await this.isOver(pending))) await this.forget(slot, pending.token);
    }
    return this.waiting();
  }

  private async isOver(pending: Pending): Promise<boolean> {
    return this.deps.now() - pending.since > LIFETIME_MS || this.send(pending);
  }

  private forget(slot: number, token: string): Promise<void> {
    return this.turn(async () => {
      // A later sign-out may have taken the slot while this one was being sent.
      if ((await this.slots())[slot]?.token === token) {
        await this.deps.secrets.remove(slotKey(slot));
      }
    });
  }

  private slots(): Promise<(Pending | null)[]> {
    return Promise.all(
      Array.from({ length: SLOTS }, (_, slot) =>
        readJson(this.deps.secrets, slotKey(slot), (raw) => pendingSchema.parse(raw)),
      ),
    );
  }

  /** Whether the sign-in is over. */
  private async send({ issuer, clientId, token }: Pending): Promise<boolean> {
    const slow = new AbortController();
    const timer = setTimeout(() => {
      slow.abort();
    }, ANSWER_MS);
    try {
      const response = await this.deps.fetch(`${issuer}/protocol/openid-connect/logout`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: clientId, refresh_token: token }).toString(),
        redirect: 'error',
        signal: slow.signal,
      });
      if (response.ok) return true;
      const body: unknown = await response.json().catch(() => null);
      // The server does not know the token any more: ended by somebody else, or run out.
      if ((body as { error?: unknown } | null)?.error === 'invalid_grant') return true;
      this.deps.report('The sign-in could not be ended', response.status);
    } catch (error) {
      this.deps.report('The sign-in could not be ended', error);
    } finally {
      clearTimeout(timer);
    }
    return false;
  }
}
