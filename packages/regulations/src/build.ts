import { createHash } from 'node:crypto';
import { REFERENCE_FILES } from './files.js';
import { link } from './link.js';
import { type Block, type ParsedEntry, parseReference } from './parse.js';
import { type Quantity, quantitiesIn } from './quantities.js';

export interface KnowledgeEntry extends ParsedEntry {
  /** SHA-256 of the statement, so that what was shown can be checked later. */
  readonly hash: string;
  /** The numbers of the statement, with their unit and bound where the text gives them. */
  readonly quantities: readonly Quantity[];
}

export interface Knowledge {
  /** Changes when any entry or note changes: a citation records it (ADR-0008 H1). */
  readonly version: string;
  readonly entries: readonly KnowledgeEntry[];
  readonly notes: readonly Block[];
}

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

export function buildKnowledge(read: (name: string) => string): Knowledge {
  const parsed = link(
    REFERENCE_FILES.map(({ name, jurisdiction }) => parseReference(name, jurisdiction, read(name))),
  );
  const entries = parsed.entries.map((entry) => ({
    ...entry,
    hash: sha256(entry.statement),
    quantities: quantitiesIn(entry.statement),
  }));
  return {
    version: `sha256:${sha256(JSON.stringify([entries, parsed.notes]))}`,
    entries,
    notes: parsed.notes,
  };
}
