import { describe, expect, it } from 'vitest';

import { buildBundle } from './bundle.js';
import { EXIT_INDETERMINATE, EXIT_NOT_VALID, EXIT_USAGE, runCli, type CliIo } from './cli-run.js';
import { makeFixture } from './test-support.js';

function io(files: Record<string, string>): CliIo & { output: string[] } {
  const output: string[] = [];
  return {
    output,
    readFile: (path) => {
      const content = files[path];
      if (content === undefined) throw new Error(`ENOENT ${path}`);
      return content;
    },
    write: (text) => output.push(text),
    now: () => '2026-12-08T09:00:00.000Z',
  };
}

async function fixtureFiles(tamper = false): Promise<Record<string, string>> {
  const { input } = await makeFixture();
  if (input.key.status !== 'ok' || input.key.value === null) throw new Error('fixture');
  const bundle = buildBundle({
    statement: input.statement,
    statementSha256: tamper ? 'f'.repeat(64) : input.statementSha256,
    envelope: input.envelope,
    evidenceSha256: input.evidenceSha256,
    sealSignature: input.sealSignature,
    chain: [],
    publicKeys: [input.key.value],
    anchor: { verdict: 'match', evidenceSha256: input.evidenceSha256 },
  });
  return {
    'bundle.json': JSON.stringify(bundle),
    'trust.json': JSON.stringify({ keys: [input.key.value], requirement: input.requirement }),
  };
}

describe('runCli', () => {
  it('prints_the_result_and_exits_3_for_a_bundle_with_nothing_wrong', async () => {
    const fake = io(await fixtureFiles());
    expect(runCli(['bundle.json', '--trust', 'trust.json'], fake)).toBe(EXIT_INDETERMINATE);
    expect(JSON.parse(fake.output.join(''))).toMatchObject({ verdict: 'indeterminate' });
  });

  it('exits_1_for_an_invalid_bundle', async () => {
    const fake = io(await fixtureFiles(true));
    expect(runCli(['bundle.json', '--trust', 'trust.json'], fake)).toBe(EXIT_NOT_VALID);
    expect(JSON.parse(fake.output.join(''))).toMatchObject({ verdict: 'invalid' });
  });

  it('exits_2_with_usage_for_missing_or_extra_arguments', () => {
    for (const args of [[], ['a'], ['a', 'b'], ['a', '--trust'], ['a', '--keys', 'k']]) {
      const fake = io({});
      expect(runCli(args, fake)).toBe(EXIT_USAGE);
      expect(fake.output.join('')).toContain('usage:');
    }
  });

  it('exits_2_naming_the_file_when_it_is_missing_or_not_json', () => {
    const fake = io({ 'junk.json': '{nope', 'obj.json': '{}' });
    expect(runCli(['absent.json', '--trust', 'obj.json'], fake)).toBe(EXIT_USAGE);
    expect(runCli(['junk.json', '--trust', 'obj.json'], fake)).toBe(EXIT_USAGE);
    expect(fake.output.join('')).toContain('absent.json');
    expect(runCli(['obj.json', '--trust', 'obj.json'], fake)).toBe(EXIT_USAGE);
    expect(fake.output.join('')).toContain('requirement');
  });
});
