import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { startSilentServer } from '../../test/support/silent-server.js';
import { BullmqEventTransport } from '../platform/events/relay/publisher.js';
import { connectValkey } from './process-runtime.js';

const silent = pino({ level: 'silent' });

describe('a Valkey that accepts the connection and never answers', () => {
  it.each([
    ['the memory report', (transport: BullmqEventTransport) => transport.memoryReport()],
    [
      'a queue depth',
      (transport: BullmqEventTransport) => transport.waitingJobs(['test.recorder']),
    ],
  ])(
    'fails %s after the command timeout',
    async (_name, read) => {
      const server = await startSilentServer();
      const connection = connectValkey(server.url, { maxRetriesPerRequest: 1 }, silent);
      const transport = new BullmqEventTransport(connection, silent, 200);
      try {
        await expect(read(transport)).rejects.toThrow();
      } finally {
        connection.disconnect();
        await server.close();
      }
    },
    5_000,
  );
});
