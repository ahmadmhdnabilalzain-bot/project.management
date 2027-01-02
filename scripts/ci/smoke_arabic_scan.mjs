// Runs inside the built API image: the Arabic test scan must be read by what the image ships.
// Mounted by smoke_images.py, which also mounts the scan.
import { readFile } from 'node:fs/promises';
import {
  arabicReadingProblem,
  createPageRecognizer,
} from '/app/dist/platform/documents/ocr/index.js';

const TESSERACT = '/usr/bin/tesseract';
const EXPECTED = ['خرسانة مسلحة', 'anemometer'];

const problem = await arabicReadingProblem(TESSERACT);
if (problem !== null) throw new Error(problem);
const recognise = createPageRecognizer({ tesseractPath: TESSERACT });
const text = await recognise(await readFile('/smoke/scan.pdf'), 1);
const missing = EXPECTED.filter((words) => !text.includes(words));
if (missing.length > 0) throw new Error(`The scan was read without: ${missing.join(', ')}`);
// smoke_images.py looks for this line.
console.log('arabic scan read');
