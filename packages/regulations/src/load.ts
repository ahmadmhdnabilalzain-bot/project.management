import { readFileSync } from 'node:fs';
import type { Knowledge } from './build.js';
import { type CodeCorpusPort, createCodeCorpus } from './corpus.js';

let loaded: CodeCorpusPort | undefined;

/** The knowledge base the build of this package wrote beside it. Read once. */
export function loadCodeCorpus(): CodeCorpusPort {
  loaded ??= createCodeCorpus(
    JSON.parse(readFileSync(new URL('./corpus.json', import.meta.url), 'utf8')) as Knowledge,
  );
  return loaded;
}
