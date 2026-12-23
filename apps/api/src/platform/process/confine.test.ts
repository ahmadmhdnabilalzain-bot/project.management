/** What a program that reads somebody's upload can reach, with the real launcher. */
import { spawn } from 'node:child_process';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { confined, confinementProblem, programFolder, type Confinement } from './confine.js';

let folder: string;
let outside: string;
let server: Server;
let port: number;

beforeAll(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), 'pm-confine-')));
  outside = await realpath(await mkdtemp(join(tmpdir(), 'pm-confine-outside-')));
  await writeFile(join(folder, 'mine'), 'mine');
  await writeFile(join(outside, 'theirs'), 'theirs');
  server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as { port: number }).port;
});

afterAll(async () => {
  server.close();
  await rm(folder, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});

interface Done {
  readonly code: number | null;
  readonly stdout: string;
}

function run(program: string, args: string[], confinement: Confinement): Promise<Done> {
  const { command, args: all } = confined(program, args, confinement);
  const child = spawn(command, all, { cwd: folder, env: {}, stdio: ['ignore', 'pipe', 'ignore'] });
  let stdout = '';
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stdout });
    });
  });
}

/** `values` reach the script as `process.argv[1]` and on: none is written into its text. */
const node = (script: string, more: Confinement = {}, values: readonly string[] = []) =>
  run(process.execPath, ['-e', script, ...values], {
    read: [programFolder(process.execPath), ...(more.read ?? [])],
    write: [folder, ...(more.write ?? [])],
  });

/** Prints the outcome of each attempt: `ok`, or the code of what refused it. */
const attempts = (list: string[]) => `
  const fs = require('node:fs');
  const net = require('node:net');
  const { spawnSync } = require('node:child_process');
  const connect = (port) => new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    socket.on('connect', () => { socket.destroy(); resolve('ok'); });
    socket.on('error', (error) => resolve(error.code));
  });
  (async () => {
    for (const attempt of [${list.join(',')}]) {
      try { console.log(await attempt() ?? 'ok'); } catch (error) { console.log(error.code); }
    }
  })();
`;

describe('a confined program', () => {
  it('works in its own folder', async () => {
    const done = await node(
      attempts([
        `() => { fs.readFileSync('mine'); }`,
        `() => { fs.writeFileSync('made', 'x'); }`,
        `() => { process.memoryUsage.rss(); }`,
      ]),
      { read: ['/proc/self'] },
    );
    expect(done.stdout.trim().split('\n')).toEqual(['ok', 'ok', 'ok']);
  });

  it('cannot read the settings of the process that started it', async () => {
    const done = await node(
      attempts([`() => { fs.readFileSync('/proc/' + process.ppid + '/environ'); }`]),
    );
    expect(done.stdout.trim()).toBe('EACCES');
  });

  it('cannot open a file outside its folder, to read or to write', async () => {
    const done = await node(
      attempts([
        `() => { fs.readFileSync(process.argv[1]); }`,
        `() => { fs.writeFileSync(process.argv[1], 'x'); }`,
        `() => { fs.writeFileSync(process.argv[2], 'x'); }`,
        `() => { fs.readFileSync('/etc/passwd'); }`,
      ]),
      {},
      [join(outside, 'theirs'), join(outside, 'new')],
    );
    expect(done.stdout.trim().split('\n')).toEqual(['EACCES', 'EACCES', 'EACCES', 'EACCES']);
  });

  it('cannot open a connection', async () => {
    const done = await node(attempts([`() => connect(Number(process.argv[1]))`]), {}, [
      String(port),
    ]);
    expect(done.stdout.trim()).toBe('EPERM');
  });

  it('cannot start another program', async () => {
    const done = await node(
      attempts([
        `() => { const made = spawnSync('/bin/true'); if (made.error) throw made.error; }`,
      ]),
    );
    expect(done.stdout.trim()).toBe('EACCES');
  });

  // Perl is on every image and can make a call by its number, which Node cannot.
  const calls = (script: string) => run('/usr/bin/perl', ['-e', script], {});

  it('cannot use a ring, which opens connections on its own', async () => {
    const done = await calls(
      'for (425, 426, 427) { my $r = syscall($_, 0, 0, 0, 0, 0, 0); print "$r ", $! + 0, "\\n" }',
    );
    expect(done.stdout.trim().split('\n')).toEqual(['-1 1', '-1 1', '-1 1']);
  });

  it.runIf(process.arch === 'x64')(
    'is ended by a call under its second x86-64 number',
    async () => {
      const done = await calls(
        '$| = 1; print "before\\n"; syscall(0x40000000 + 39); print "alive\\n"',
      );
      expect(done.stdout).toBe('before\n');
      expect(done.code).toBeNull();
    },
  );

  it('runs nothing when a rule cannot be set', async () => {
    const done = await run('/bin/true', [], { write: [join(folder, 'no-such-folder')] });
    expect(done.code).toBe(125);
  });

  it('says that this machine can confine, or in plain words why not', async () => {
    await expect(confinementProblem()).resolves.toBeNull();
    await expect(confinementProblem({ perlPath: '/bin/false' })).resolves.toContain('Landlock');
  });
});
