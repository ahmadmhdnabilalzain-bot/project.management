// Stands for a parser that was taken over: reports what it can reach.
import { connect } from 'node:net';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { Worker } from 'node:worker_threads';
// Copied beside the compiled compositor, so that this is the real one.
import { armWatchdog } from './watchdog.js';

const attempt = async (label, action) => {
  try {
    await action();
    return `${label}: allowed`;
  } catch (error) {
    return `${label}: ${error.code}`;
  }
};
const dial = () =>
  new Promise((resolve, reject) => {
    const socket = connect(9, '127.0.0.1');
    socket.on('connect', resolve);
    socket.on('error', reject);
  });

// A thread started without the parent's flags must not get the rights back.
const thread = () =>
  new Promise((resolve, reject) => {
    const worker = new Worker('1', { eval: true, execArgv: [] });
    worker.on('exit', resolve);
    worker.on('error', reject);
  });

process.on('message', async () => {
  await armWatchdog({ maxMemoryBytes: 2 ** 30, timeoutMs: 60_000 });
  const value = [
    await attempt('read', () => readFileSync('/etc/hostname')),
    await attempt('write', () => writeFileSync(new URL('./probe-output', import.meta.url), '')),
    await attempt('run', () => execFileSync(process.execPath, ['--version'])),
    await attempt('connect', dial),
    await attempt('thread', thread),
    `environment: ${Object.keys(process.env).filter((key) => !key.startsWith('NODE_CHANNEL')).length}`,
  ];
  process.send({ ok: true, value }, () => process.disconnect());
});
