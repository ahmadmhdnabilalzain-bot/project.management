/** Run by `pnpm build`: writes the knowledge base beside the compiled package. Never committed. */
import { readFileSync, writeFileSync } from 'node:fs';
import { buildKnowledge } from './build.js';

const folder = new URL('../../../docs/product/source/regulations/', import.meta.url);
const knowledge = buildKnowledge((name) => readFileSync(new URL(name, folder), 'utf8'));
writeFileSync(new URL('./corpus.json', import.meta.url), JSON.stringify(knowledge));
process.stdout.write(`${String(knowledge.entries.length)} entries, ${knowledge.version}\n`);
