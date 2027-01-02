/** The words of a file as the text job leaves them, for the sessions that read a book. */
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import { type Person, run, userOf } from './submittal-story.fixture.js';
