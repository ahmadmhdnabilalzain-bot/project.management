/**
 * The app asks for the phone's own lock when it starts and when it was away too long (phone design
 * §4). Anything it cannot know, it answers by asking.
 */
import type { Clock, Store } from './ports';
import { serial } from './serial';

export const LOCK_AFTER_MS = 15 * 60_000;
/** When an open app was left. Absent after a restart means: ask. */
export const LEFT_KEY = 'left-open-at';

export interface DeviceLock {
  /** Whether the phone has a screen lock at all: a code, a pattern or a biometric. */
  isSet(): Promise<boolean>;
  /** Asks for it. False when the person gave up or failed. */
  ask(prompt: string): Promise<boolean>;
}

/** `away`: was open, and covered since it was left. Coming back decides what follows. */
export type LockState = 'checking' | 'open' | 'away' | 'locked' | 'no-lock';

export class ScreenLock {
  private state: LockState = 'checking';
  /** Kept in memory too, so that a keystore that refuses to write does not keep the app open. */
  private leftAt: number | null = null;
  /** Set while the app is in the background, whatever its state. */
  private awaySince: number | null = null;
  private asking: Promise<void> | null = null;
  private readonly listeners = new Set<() => void>();
  /** Leaving and coming back follow each other quickly; neither may overtake the other. */
  private readonly inTurn = serial();

  constructor(
    private readonly deps: {
      readonly store: Store;
      readonly device: DeviceLock;
      readonly now: Clock;
      readonly report: (message: string, error: unknown) => void;
    },
  ) {}

  readonly current = (): LockState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** At start and whenever the app is in front again. */
  comeBack(): Promise<void> {
    this.awaySince = null;
    return this.inTurn(async () => {
      const isSet = await this.isSet();
      if (isSet !== true) {
        this.become(isSet === false ? 'no-lock' : 'locked');
        return;
      }
      const leftAt = await this.takeLeft();
      if (this.state === 'locked') return;
      // Still open and never left: the phone only reports the app active again.
      if (this.state === 'open' && leftAt === null) return;
      const away = leftAt === null ? null : this.deps.now() - leftAt;
      const wasBriefly = away !== null && away >= 0 && away < LOCK_AFTER_MS;
      this.become(wasBriefly && this.state !== 'no-lock' ? 'open' : 'locked');
    });
  }

  /** Going to the background. Only an open app notes it: leaving a locked one never opens it. */
  leave(): Promise<void> {
    const at = this.deps.now();
    this.awaySince = at;
    return this.inTurn(async () => {
      if (this.state === 'open') await this.cover(at);
    });
  }

  /** The person has just proven who they are by signing in. */
  signedIn(): Promise<void> {
    return this.inTurn(async () => {
      if ((await this.isSet()) !== true) return;
      await this.takeLeft();
      await this.open();
    });
  }

  unlock(prompt: string): Promise<void> {
    if (this.state !== 'locked') return Promise.resolve();
    // Not in turn: the phone's own dialog may send the app to the background and back meanwhile.
    this.asking ??= this.ask(prompt);
    return this.asking;
  }

  private async ask(prompt: string): Promise<void> {
    try {
      if (await this.deps.device.ask(prompt)) await this.inTurn(() => this.open());
    } catch (error) {
      this.deps.report('The screen lock could not be asked for', error);
    } finally {
      this.asking = null;
    }
  }

  /** Opens the app, or keeps it covered if it is behind: the time away counts from when it left. */
  private async open(): Promise<void> {
    if (this.awaySince === null) this.become('open');
    else await this.cover(this.awaySince);
  }

  private async cover(leftAt: number): Promise<void> {
    this.leftAt = leftAt;
    this.become('away');
    try {
      await this.deps.store.write(LEFT_KEY, String(leftAt));
    } catch (error) {
      this.deps.report('The time the app was left could not be stored', error);
    }
  }

  /** `null` when the phone could not say. */
  private async isSet(): Promise<boolean | null> {
    try {
      return await this.deps.device.isSet();
    } catch (error) {
      this.deps.report('The screen lock could not be checked', error);
      return null;
    }
  }

  private async takeLeft(): Promise<number | null> {
    const inMemory = this.leftAt;
    this.leftAt = null;
    try {
      const stored = await this.deps.store.read(LEFT_KEY);
      if (stored === null) return inMemory;
      await this.deps.store.remove(LEFT_KEY);
      return inMemory ?? Number(stored);
    } catch (error) {
      this.deps.report('The time the app was left could not be read', error);
      return inMemory;
    }
  }

  private become(state: LockState): void {
    if (state === this.state) return;
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}
