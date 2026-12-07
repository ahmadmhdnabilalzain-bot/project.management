import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const git = promisify(execFile);

/** True when `git status` under `cwd` shows no modified, staged or untracked files. */
export async function isGitTreeClean(cwd: string): Promise<boolean> {
  const { stdout } = await git('git', ['status', '--porcelain', '--untracked-files=normal'], {
    cwd,
  });
  return stdout.trim() === '';
}
