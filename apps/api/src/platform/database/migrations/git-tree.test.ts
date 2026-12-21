import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isGitTreeClean } from './git-tree.js';

describe('isGitTreeClean', () => {
  let repo: string;
  const git = (...args: string[]): void => {
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {
      cwd: repo,
      stdio: 'ignore',
    });
  };

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'git-tree-'));
    git('init', '-q');
    writeFileSync(join(repo, 'a.txt'), 'a');
    git('add', '.');
    git('commit', '-q', '-m', 'init');
  });
  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  it('is clean right after a commit', async () => {
    expect(await isGitTreeClean(repo)).toBe(true);
  });

  it('is dirty with a modified file, a staged file or an untracked file', async () => {
    writeFileSync(join(repo, 'a.txt'), 'changed');
    expect(await isGitTreeClean(repo)).toBe(false);
    git('checkout', '--', 'a.txt');
    writeFileSync(join(repo, 'b.txt'), 'b');
    expect(await isGitTreeClean(repo)).toBe(false);
    git('add', 'b.txt');
    expect(await isGitTreeClean(repo)).toBe(false);
  });
});
