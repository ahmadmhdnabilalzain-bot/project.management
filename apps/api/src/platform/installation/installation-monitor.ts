/** What the last check of the installation said, for operators to see in the readiness body. */

/** `unchecked` in `local` and `demo`, which are never checked. */
export type InstallationStatus = 'unchecked' | 'up' | 'down';

export class InstallationMonitor {
  private last: InstallationStatus = 'unchecked';

  constructor(private readonly probe: () => Promise<void>) {}

  /** Runs the probe, records the outcome and rejects as the probe does. */
  readonly check = async (): Promise<void> => {
    try {
      await this.probe();
      this.last = 'up';
    } catch (error) {
      this.last = 'down';
      throw error;
    }
  };

  status(): InstallationStatus {
    return this.last;
  }
}
