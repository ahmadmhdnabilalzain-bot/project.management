import { Redis } from 'ioredis';
import { describe, expect, it, vi } from 'vitest';
import { BullmqEventTransport } from './publisher.js';

describe('the Valkey transport', () => {
  it('logs a queue error by class, instead of letting BullMQ print it', async () => {
    // Nothing listens on port 1: every attempt to connect fails.
    const connection = new Redis('redis://127.0.0.1:1', {
      maxRetriesPerRequest: 1,
      retryStrategy: () => 20,
    });
    connection.on('error', () => undefined);
    const warn = vi.fn();
    const printed = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const transport = new BullmqEventTransport(connection, { warn });

    // Not awaited: BullMQ holds the command until a connection exists, which is never here.
    void transport.waitingJobs(['test.recorder']).catch(() => undefined);
    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalled();
    });

    expect(warn.mock.calls[0]?.[0]).toMatchObject({ code: 'VALKEY_QUEUE_ERROR' });
    expect(printed).not.toHaveBeenCalled();
    connection.disconnect();
    printed.mockRestore();
  });
});
