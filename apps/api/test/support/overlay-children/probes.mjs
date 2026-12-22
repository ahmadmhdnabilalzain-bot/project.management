// Stands for a parser that was taken over: reports what it can reach.
import { connect } from 'node:net';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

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

process.on('message', async () => {
  const value = [
    await attempt('read', () => readFileSync('/etc/hostname')),
    await attempt('write', () => writeFileSync('/tmp/overlay-probe', '')),
    await attempt('run', () => execFileSync(process.execPath, ['--version'])),
    await attempt('connect', dial),
    `environment: ${Object.keys(process.env).filter((key) => !key.startsWith('NODE_CHANNEL')).length}`,
  ];
  process.send({ ok: true, value }, () => process.disconnect());
});
