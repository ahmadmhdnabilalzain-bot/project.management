import { logFailure } from '../audit/cli/log-failure.js';
import type { SnapshotDirectory } from './snapshots.js';
import type { GuardedStore, StoreState } from './store-api.js';

/**
 * One round of the guard: is the store usable, is a backup due, is the last good one too old.
 * Each condition is told once when it starts, again every `repeatMinutes` while it lasts, and once
 * when it ends.
 */
export interface Alerter {
  send(subject: string, text: string): Promise<void>;
}

export interface GuardLogger {
  info(fields: object, message: string): void;
  error(fields: object, message: string): void;
}

export interface GuardSettings {
  readonly intervalHours: number;
  readonly maxAgeHours: number;
  readonly keepDays: number;
  readonly repeatMinutes: number;
}

type Condition = 'sealed' | 'backupStale';

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

const MESSAGES: Record<Condition, { subject: string; text: string; cleared: string }> = {
  sealed: {
    subject: 'Key store sealed or unreachable: the application is down',
    text: 'Nobody can sign in or work until the key store is unsealed. Share holders: follow "Unsealing" in the key store runbook. Nothing is lost.',
    cleared: 'The key store is unsealed again.',
  },
  backupStale: {
    subject: 'Key store backup is late',
    text: 'There is no recent snapshot of the key store. Check the guard log and the backup token, then take a snapshot.',
    cleared: 'The key store has a recent snapshot again.',
  },
};

export class KeyGuard {
  /** When each active condition was last told. */
  private readonly told = new Map<Condition, number>();

  constructor(
    private readonly store: GuardedStore,
    private readonly snapshots: Pick<SnapshotDirectory, 'newest' | 'add' | 'prune'>,
    private readonly alerter: Alerter,
    private readonly logger: GuardLogger,
    private readonly settings: GuardSettings,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** `beat` is called while a long snapshot is arriving. */
  async check(beat: () => void = () => undefined): Promise<void> {
    const state = await this.store.state();
    await this.report('sealed', state !== 'unsealed', { state });
    await this.backUp(state, beat);
    const newest = await this.snapshots.newest();
    const age = newest === null ? null : this.now().getTime() - newest.getTime();
    await this.report('backupStale', age === null || age > this.settings.maxAgeHours * HOUR_MS, {
      newest: newest?.toISOString() ?? null,
    });
  }

  private async backUp(state: StoreState, beat: () => void): Promise<void> {
    if (state !== 'unsealed') return;
    try {
      const newest = await this.snapshots.newest();
      const due = this.settings.intervalHours * HOUR_MS;
      if (newest !== null && this.now().getTime() - newest.getTime() < due) return;
      const file = await this.snapshots.add(this.now(), (target) =>
        this.store.snapshot(target, beat),
      );
      const removed = await this.snapshots.prune(this.now(), this.settings.keepDays);
      this.logger.info({ file, removed }, 'Key store snapshot taken');
    } catch (error) {
      // Tried again on the next round; the age alert is what reaches people.
      logFailure(this.logger, error, 'Key store snapshot failed');
    }
  }

  private async report(condition: Condition, active: boolean, fields: object): Promise<void> {
    const last = this.told.get(condition);
    const message = MESSAGES[condition];
    if (!active) {
      if (last === undefined) return;
      if (await this.tell(`Resolved: ${message.subject}`, message.cleared)) {
        this.told.delete(condition);
      }
      return;
    }
    const now = this.now().getTime();
    if (last !== undefined && now - last < this.settings.repeatMinutes * MINUTE_MS) return;
    this.logger.error({ alert: condition, ...fields }, message.subject);
    if (await this.tell(message.subject, message.text)) {
      this.told.set(condition, now);
    }
  }

  /** False when the mail did not leave, so the next round tries again. */
  private async tell(subject: string, text: string): Promise<boolean> {
    try {
      await this.alerter.send(subject, text);
      return true;
    } catch (error) {
      // A mail error can echo the addresses: name and code only.
      logFailure(this.logger, error, 'The alert could not be sent');
      return false;
    }
  }
}
