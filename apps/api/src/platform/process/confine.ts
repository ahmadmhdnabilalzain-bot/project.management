/**
 * The one way a program that reads somebody's upload is started (`apps/api/confine/confine.pl`):
 * it gets the files it is given and its libraries, no connection, and no other process.
 */
import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const LAUNCHER = fileURLToPath(new URL('../../../confine/confine.pl', import.meta.url));
const PERL = '/usr/bin/perl';

export interface Confinement {
  /** Folders and files the program may read, beside the system's libraries. */
  readonly read?: readonly string[];
  /** Folders it may read and write. They must exist. */
  readonly write?: readonly string[];
}

export interface ConfinedCommand {
  readonly command: string;
  readonly args: string[];
}

/** `program` is an absolute path. */
export function confined(
  program: string,
  args: readonly string[],
  { read = [], write = [] }: Confinement,
  perlPath = PERL,
): ConfinedCommand {
  return {
    command: perlPath,
    args: [
      LAUNCHER,
      ...read.flatMap((path) => ['--read', path]),
      ...write.flatMap((path) => ['--write', path]),
      '--',
      program,
      ...args,
    ],
  };
}

/** The installation a program belongs to, as `/usr` for `/usr/bin/python3`: its libraries. */
export function programFolder(
  program: string,
  resolve: (path: string) => string = realpathSync,
): string {
  const folder = dirname(dirname(resolve(program)));
  // Of a program in `/bin`, this would be everything.
  if (folder === '/') throw new Error(`The folder of ${program} would be the whole system.`);
  return folder;
}

/** What an operator has to change, for the log. */
const REQUIREMENT =
  'Uploaded files are not processed: this server cannot confine the programs that read them. ' +
  'It needs Linux 5.13 or later with Landlock enabled (the kernel boot setting `lsm=` must list ' +
  '`landlock`), and a container profile that allows the Landlock and seccomp system calls.';

/** `null` when programs can be confined here; otherwise why not, in words for the log. */
export async function confinementProblem({ perlPath = PERL } = {}): Promise<string | null> {
  const { command, args } = confined('/usr/bin/true', [], {}, perlPath);
  return new Promise((resolve) => {
    let said = '';
    const child = spawn(command, args, { env: {}, stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr.on('data', (chunk: Buffer) => {
      said = (said + chunk.toString()).slice(0, 500);
    });
    child.on('error', (error) => {
      resolve(`${REQUIREMENT} (${error.message})`);
    });
    child.on('close', (code) => {
      resolve(code === 0 ? null : `${REQUIREMENT} (${said.trim() || `exit ${String(code)}`})`);
    });
  });
}
