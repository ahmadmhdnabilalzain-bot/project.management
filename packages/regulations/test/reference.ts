import { readFileSync } from 'node:fs';
import { buildKnowledge } from '../src/build.js';
import { REFERENCE_FILES } from '../src/files.js';

const FOLDER = new URL('../../../docs/product/source/regulations/', import.meta.url);

export const readSource = (name: string): string => readFileSync(new URL(name, FOLDER), 'utf8');

export const SOURCES = new Map(REFERENCE_FILES.map((file) => [file.name, readSource(file.name)]));

export const KNOWLEDGE = buildKnowledge(readSource);
