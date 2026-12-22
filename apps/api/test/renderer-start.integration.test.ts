/** A renderer that fails to start must say why: CI only has what the test run prints. */
import { GenericContainer, Wait } from 'testcontainers';
import { describe, expect, it } from 'vitest';
import { readRendererService, startKeepingLog } from './support/renderer.js';

describe('a renderer that does not start', () => {
  it('fails_with_the_containers_own_log', async () => {
    const { image } = await readRendererService();
    const broken = new GenericContainer(image)
      .withEntrypoint(['sh', '-c', 'echo chromium could not start; exit 1'])
      .withWaitStrategy(Wait.forLogMessage('Gotenberg started'))
      .withStartupTimeout(20_000);
    await expect(startKeepingLog(broken, '1000680000:0')).rejects.toThrow(
      /user 1000680000:0[\s\S]*chromium could not start/,
    );
  });
});
