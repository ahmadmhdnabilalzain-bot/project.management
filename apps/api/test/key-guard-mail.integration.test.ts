import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { smtpAlerter } from '../src/platform/key-custody/mailer.js';

/** An alert through a real mail server: what the share holders would receive. */

const IMAGE =
  'axllent/mailpit:v1.35.1@sha256:1f1a10999bb1ff72519f4d2693b1e08d878dd90f3beeb6abb5ecf1889f960721';

let server: StartedTestContainer;

beforeAll(async () => {
  server = await new GenericContainer(IMAGE)
    .withExposedPorts(1025, 8025)
    .withWaitStrategy(Wait.forListeningPorts())
    .start();
});
afterAll(async () => {
  await server.stop();
});

const inbox = async () => {
  const url = `http://${server.getHost()}:${String(server.getMappedPort(8025))}/api/v1/messages`;
  const response = await fetch(url);
  return (await response.json()) as {
    messages: { Subject: string; To: { Address: string }[]; Snippet: string }[];
  };
};

describe('key guard mail', () => {
  it('reaches every share holder and names the installation', async () => {
    const alerter = smtpAlerter(
      {
        host: server.getHost(),
        port: server.getMappedPort(1025),
        secure: false,
        from: 'alerts@example.test',
        auth: null,
      },
      ['one@example.test', 'two@example.test'],
      'ci-client',
    );
    await alerter.send('Key store backup is late', 'Body.');
    const { messages } = await inbox();
    expect(messages).toHaveLength(1);
    expect(messages[0]?.Subject).toBe('Key store backup is late');
    expect(messages[0]?.To.map((to) => to.Address)).toEqual([
      'one@example.test',
      'two@example.test',
    ]);
    expect(messages[0]?.Snippet).toContain('Installation: ci-client');
  });
});
