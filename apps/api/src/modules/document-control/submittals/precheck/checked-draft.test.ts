import type { PrecheckFinding } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { checkedDraft, type Looked } from './checked-draft.js';

const FILE = '6f1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const looked: Looked = { rowVersion: 3, fileIds: [FILE], unread: false, findings: [] };
const draft = {
  rowVersion: 3,
  files: [{ attachmentId: FILE }],
} as unknown as Parameters<ReturnType<typeof checkedDraft>['assertStands']>[0];

const missing: PrecheckFinding = {
  checkKey: 'title_block_present',
  result: 'fail',
  severity: 'block',
  attachmentId: FILE,
  filename: 'a.pdf',
  sheetRef: '1',
  detailCode: 'TITLE_BLOCK_FIELD_MISSING',
  found: null,
  expected: 'revision, date',
};

describe('what the checks of a submit looked at', () => {
  it('stands for the draft it looked at', () => {
    expect(() => {
      checkedDraft(looked).assertStands(draft);
    }).not.toThrow();
  });

  it.each([
    ['nothing was looked at', null],
    ['the draft has changed since', { ...looked, rowVersion: 2 }],
    ['a file was added since', { ...looked, fileIds: [] }],
    ['a file was replaced since', { ...looked, fileIds: ['another'] }],
    ['a drawing had no copy to read yet', { ...looked, unread: true }],
  ])('does not stand when %s', (_, then) => {
    expect(() => {
      checkedDraft(then).assertStands(draft);
    }).toThrow(/Send it again/);
  });

  it('names each failing field by the place of its file', () => {
    expect(() => {
      checkedDraft({ ...looked, findings: [missing] }).assertStands(draft);
    }).toThrow(
      expect.objectContaining({
        fieldErrors: [
          {
            path: 'checks.title_block_present.files.0.revision',
            message: 'TITLE_BLOCK_FIELD_MISSING',
          },
          { path: 'checks.title_block_present.files.0.date', message: 'TITLE_BLOCK_FIELD_MISSING' },
        ],
      }),
    );
  });
});
