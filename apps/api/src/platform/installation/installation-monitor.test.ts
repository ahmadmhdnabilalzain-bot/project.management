import { describe, expect, it, vi } from 'vitest';
import { InstallationMonitor } from './installation-monitor.js';

describe('InstallationMonitor', () => {
  it('is unchecked until asked, then says what the last check said', async () => {
    const probe = vi.fn<() => Promise<void>>().mockResolvedValue();
    const monitor = new InstallationMonitor(probe);
    expect(monitor.status()).toBe('unchecked');

    await monitor.check();
    expect(monitor.status()).toBe('up');

    probe.mockRejectedValueOnce(new Error('unreachable'));
    await expect(monitor.check()).rejects.toThrow('unreachable');
    expect(monitor.status()).toBe('down');

    await monitor.check();
    expect(monitor.status()).toBe('up');
  });
});
