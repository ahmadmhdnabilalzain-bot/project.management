import { ABU_DHABI } from './left-out/abu-dhabi.js';
import { DUBAI } from './left-out/dubai.js';
import { FEDERAL } from './left-out/federal.js';
import { NORTHERN } from './left-out/northern.js';
import { RAS_AL_KHAIMAH } from './left-out/ras-al-khaimah.js';
import { SHARJAH } from './left-out/sharjah.js';
import type { LeftOutLines } from './left-out/types.js';

/**
 * The lines of the reference that are in no entry, and why. A line that is loose and not listed
 * here fails the completeness test: that is how an entry cut short is found.
 */
export const LEFT_OUT_SECTIONS: readonly { heading: RegExp; why: string }[] = [
  { heading: /^(Contents|Table of contents)$/, why: 'a table of contents' },
  { heading: /^How to use this file$/, why: 'instructions for using the files' },
  { heading: /still missing|Not obtained|Needs browser/i, why: 'what the research did not get' },
  {
    heading: /^(\d+\.? )?Superseded|^Third pass: entries replaced$|Corrections to earlier/i,
    why: 'old rules; a correction of an entry is carried on it as an update',
  },
  { heading: /How this was read|Coverage by chapter/, why: 'how the research was done' },
];

/** Single blocks inside sections that hold rules: each is named by its first words. */
export const LEFT_OUT_LINES: readonly LeftOutLines[] = [
  ...ABU_DHABI,
  ...DUBAI,
  ...SHARJAH,
  ...NORTHERN,
  ...RAS_AL_KHAIMAH,
  ...FEDERAL,
];
