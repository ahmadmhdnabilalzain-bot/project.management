/** TEMPORARY: evidence for the restricted-user start failure on the CI runner. Removed after. */
import { readFile } from 'node:fs/promises';
import { GenericContainer } from 'testcontainers';
import { it } from 'vitest';
import { readRendererService, startRenderer } from './support/renderer.js';

const USER = '1000680000:0';
const out = (...parts: unknown[]): void => {
  process.stderr.write(`DIAG ${parts.join(' ')}\n`);
};

it('reports_what_the_restricted_user_sees', async () => {
  const service = await readRendererService();
  for (const file of [
    '/proc/sys/kernel/apparmor_restrict_unprivileged_userns',
    '/proc/sys/user/max_user_namespaces',
    '/proc/sys/kernel/yama/ptrace_scope',
    '/proc/sys/fs/suid_dumpable',
  ]) {
    out(file, await readFile(file, 'utf8').catch(() => 'absent'));
  }
  const probe = await new GenericContainer(service.image)
    .withUser(USER)
    .withTmpFs({ '/tmp': 'mode=1777', '/home/gotenberg': 'mode=1777' })
    .withEntrypoint(['sleep'])
    .withCommand(['600'])
    .start();
  const run = async (label: string, script: string): Promise<void> => {
    const { output, exitCode } = await probe.exec(['bash', '-c', script]);
    out(label, `exit=${exitCode}`, `\n${output.slice(-2500)}`);
  };
  await run('identity', 'id; echo HOME=$HOME; uname -r; cat /proc/self/attr/current');
  await run('dirs', "stat -c '%a %u:%g %n' / /tmp /home/gotenberg /dev/shm; df /dev/shm /tmp");
  for (const home of ['/', '/home/gotenberg']) {
    await run(
      `chromium HOME=${home}`,
      `HOME=${home} timeout 30 chromium --headless --no-sandbox --disable-gpu --enable-logging=stderr --v=0 --dump-dom about:blank 2>&1 | head -c 4000; echo status=\${PIPESTATUS[0]}`,
    );
  }
  await probe.stop();
  for (const home of ['/', '/home/gotenberg']) {
    try {
      const renderer = await startRenderer({
        user: USER,
        environment: { ...service.environment, HOME: home, LOG_LEVEL: 'debug' },
      });
      out(`renderer HOME=${home}`, 'started');
      await renderer.stop();
    } catch (error) {
      out(`renderer HOME=${home}`, 'FAILED', String(error).slice(-6000));
    }
  }
}, 400_000);
