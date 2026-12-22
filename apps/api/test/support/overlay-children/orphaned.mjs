/**
 * The real watchdog under a main thread that never yields, with a parent that does not stop it:
 * what is left when the parent is killed. Copied beside the built compositor.
 */
import { armWatchdog } from './watchdog.js';

process.once('message', () => {
  void armWatchdog({ maxMemoryBytes: 2 ** 30, timeoutMs: 300 }).then(() => {
    for (;;);
  });
});
