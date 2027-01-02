/**
 * `tsx src/installation-setup/cli/check-client-folder.ts <folder>`: accepts or refuses a client
 * folder by the rules the API starts with. `scripts/release/client.py` runs it on a new copy.
 */
import { resolve } from 'node:path';
import { clientFolderProblem } from '../client-folder-check.js';

const folder = process.argv[2];
const problem =
  folder === undefined
    ? 'usage: check-client-folder <folder>'
    : clientFolderProblem(resolve(folder));
if (problem !== undefined) {
  process.stderr.write(`${problem}\n`);
  process.exitCode = 1;
}
