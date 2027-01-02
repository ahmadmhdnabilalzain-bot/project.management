/** Whether this server can read scans; asked once, when the worker starts. */
import { spawn } from 'node:child_process';
import { OCR_LANGUAGES } from './tesseract.js';

/** `null` when it can; otherwise why not, in words for the log. */
export function recognitionProblem(tesseractPath: string): Promise<string | null> {
  const requirement = `Scans are not read: ${tesseractPath} with the ${OCR_LANGUAGES.join(' and ')} data is needed`;
  return new Promise((resolve) => {
    let listed = '';
    const child = spawn(tesseractPath, ['--list-langs'], {
      env: {},
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const collect = (chunk: Buffer) => {
      listed = (listed + chunk.toString()).slice(0, 4_000);
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', (error) => {
      resolve(`${requirement} (${error.message}).`);
    });
    child.on('close', (code) => {
      const found = new Set(listed.split(/\s+/));
      const missing = OCR_LANGUAGES.filter((language) => !found.has(language));
      if (code !== 0) resolve(`${requirement} (it ended with ${String(code)}).`);
      else
        resolve(missing.length === 0 ? null : `${requirement} (missing: ${missing.join(', ')}).`);
    });
  });
}
